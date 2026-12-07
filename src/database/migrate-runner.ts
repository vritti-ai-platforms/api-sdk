import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type { Pool as PgPool } from 'pg';
import { Pool } from 'pg';

export interface MigrateHookContext {
  pool: PgPool;
  schema: string;
  appRole: string;
}

export interface MigrateRunnerOptions {
  migrationsFolder: string;
  migrationsTable: string;
  schema: string;
  migrationSchema: string;
  // Folder of idempotent .sql files for database objects Drizzle cannot express — triggers,
  // trigger functions, views. Re-applied in filename order on every deploy, so a dropped object
  // heals itself; drop the folder once Drizzle Kit manages these entities natively.
  objectsFolder?: string;
  // Runs as the owner before the migrations, for what they rely on existing (roles a policy names)
  beforeMigrate?: (context: MigrateHookContext) => Promise<void>;
  // Runs as the owner after the migrations and the app role's grants, for further grants
  afterMigrate?: (context: MigrateHookContext) => Promise<void>;
}

// Validates and quotes a Postgres identifier (role/schema names can't be bound as query params).
export function quoteIdent(name: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_$]*$/.test(name)) {
    throw new Error(`Unsafe SQL identifier: ${name}`);
  }
  return `"${name}"`;
}

// Reads a required environment variable or throws.
export function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} environment variable is required`);
  }
  return value;
}

// Replays every .sql file in the objects folder, in filename order, on the owner connection
async function applyObjects(pool: Pool, objectsFolder?: string): Promise<void> {
  if (!objectsFolder || !existsSync(objectsFolder)) return;

  const files = readdirSync(objectsFolder)
    .filter((name) => name.endsWith('.sql'))
    .sort();
  if (files.length === 0) return;

  console.log(`[migrate] applying ${files.length} database object file(s) from ${objectsFolder}`);
  for (const file of files) {
    const sql = readFileSync(join(objectsFolder, file), 'utf8').trim();
    if (!sql) continue;
    try {
      await pool.query(sql);
      console.log(`[migrate]   ${file}`);
    } catch (error) {
      throw new Error(`object file ${file} failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

// Grants a role a schema's tables, sequences and functions, and those the owner creates in it later; idempotent
export async function grantSchemaAccess(pool: PgPool, schema: string, role: string): Promise<void> {
  const quotedSchema = quoteIdent(schema);
  const quotedRole = quoteIdent(role);
  await pool.query(`
      GRANT USAGE ON SCHEMA ${quotedSchema} TO ${quotedRole};
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES   IN SCHEMA ${quotedSchema} TO ${quotedRole};
      GRANT USAGE, SELECT                  ON ALL SEQUENCES IN SCHEMA ${quotedSchema} TO ${quotedRole};
      GRANT EXECUTE                        ON ALL FUNCTIONS IN SCHEMA ${quotedSchema} TO ${quotedRole};
      ALTER DEFAULT PRIVILEGES IN SCHEMA ${quotedSchema} GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES    TO ${quotedRole};
      ALTER DEFAULT PRIVILEGES IN SCHEMA ${quotedSchema} GRANT USAGE, SELECT                  ON SEQUENCES TO ${quotedRole};
      ALTER DEFAULT PRIVILEGES IN SCHEMA ${quotedSchema} GRANT EXECUTE                        ON FUNCTIONS TO ${quotedRole};
    `);
}

// Applies Drizzle migrations as the owner, then idempotently grants the runtime app role schema access; the hooks run
// around them on the same owner connection
export async function runMigrationsAndGrants(options: MigrateRunnerOptions): Promise<void> {
  const directUrl = requiredEnv('PRIMARY_DB_DATABASE_DIRECT_URL');
  const dbSchema = options.schema;
  const migrationSchema = options.migrationSchema;
  const appRole = requiredEnv('PRIMARY_DB_USERNAME');

  // Single connection as the owner role — runs both DDL and the grants below.
  const pool = new Pool({ connectionString: directUrl, max: 1 });
  const db = drizzle({ client: pool });
  const hookContext: MigrateHookContext = { pool, schema: dbSchema, appRole };

  try {
    await options.beforeMigrate?.(hookContext);

    console.log(`[migrate] applying migrations from ${options.migrationsFolder}`);
    await migrate(db, {
      migrationsFolder: options.migrationsFolder,
      migrationsTable: options.migrationsTable,
      migrationsSchema: migrationSchema,
    });

    // Before the grants, so GRANT EXECUTE ON ALL FUNCTIONS covers anything created here rather
    // than relying on ALTER DEFAULT PRIVILEGES ordering.
    await applyObjects(pool, options.objectsFolder);

    console.log(`[migrate] granting ${dbSchema} privileges to ${appRole}`);
    await grantSchemaAccess(pool, dbSchema, appRole);

    await options.afterMigrate?.(hookContext);

    console.log('[migrate] done');
  } finally {
    await pool.end();
  }
}
