// Subpath entry: @vritti/api-sdk/migrate — DB migration + grants runner for release-phase one-shots.
export {
  grantSchemaAccess,
  type MigrateHookContext,
  type MigrateRunnerOptions,
  quoteIdent,
  requiredEnv,
  runMigrationsAndGrants,
} from './database/migrate-runner';
