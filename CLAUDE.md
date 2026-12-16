# @vritti/api-sdk

Shared NestJS server SDK used by: vritti-cloud (cloud-server), vritti-core (core-server, commerce-service), voop (upcoming).

## Commands

```bash
pnpm build       # tsc --noEmit && tsup
pnpm lint        # Biome lint
pnpm check       # Biome check --write
```

## Critical Rules

### No `any` — ever

Never use `any` in this package. This is a shared SDK — `any` leaks through to every consumer.

- Use `unknown` when the type is truly indeterminate, then narrow with type guards.
- Import types from their source packages (e.g. `import type { MultipartFile } from '@fastify/multipart'`) rather than casting to `any`.
- If a third-party library lacks types, add a minimal type declaration — do not fall back to `any`.

### Exception System (RFC 9457)

See `.claude/rules/error-handling.md`. Exceptions use `ProblemOptions`:
- `label` — short heading (2-4 words, Title Case)
- `detail` — actionable sentence
- `errors[]` — field-specific errors (`{ field, message }`) for inline form display

### Export Conventions

- `export function` for services, hooks, utilities
- `export const` for components and constants

### Build Output

Entry points are defined in `tsup.config.ts` — one per subpath in the package.json `exports` map (`.`, `./migrate`, `./nats`, `./decimal`, `./drizzle-orm`, `./drizzle-pg-core`, `./xlsx`, `./lodash`, `./money`, `./ordering`, `./icons`, `./cache`, `./email`, `./crypto`, `./crypto/password`, `./crypto/seal`). The package is generic — anything Vritti-specific (catalog snapshots and licensing,
workspace NATS headers and roles, signed control-plane requests) lives in `@vritti/platform` (`../vritti-platform`);
api-sdk offers the seams it plugs into (`NatsContextCodec` for `NatsClientModule.forRoot`, `createRpcContextDecorator`,
`runMigrationsAndGrants`' `beforeMigrate` / `afterMigrate` hooks). Heavy or optional dependencies (ioredis, @getbrevo/brevo, dinero.js, xlsx, nats, icon-names.json, argon2, libsodium-wrappers) stay off the main barrel — new modules with such deps get their own subpath.

## Structure

```
src/
├── config/          # Configuration module
├── database/        # DatabaseModule, base repositories, shared DTOs
├── decorators/      # Validation/transform decorators (IsCode, Trim, IsDateTime)
├── files/           # Multipart upload decorators (UploadedFile, UploadedFiles, MultipartDto)
├── exceptions/      # RFC 9457 exception classes + HttpExceptionFilter
├── guards/          # Auth guards
├── brevo/           # Email service (Brevo)
├── crypto/          # Encryption, hashing, HMAC, random codes, Ed25519, signed documents; password (argon2), seal (libsodium)
├── ordering/        # Order keys (fractional-indexing, bundled): moves, over-time order, re-spacing, order_key SQL
├── redis/           # Redis module
└── index.ts         # Main barrel export
```

## Crypto (`@vritti/api-sdk/crypto`)

Every service hashes, signs and encrypts through this subpath; never call `node:crypto` for these directly.

- **`crypto`** (node:crypto only): `encryptValue` / `decryptValue` (AES-256-GCM, key = sha256 of the secret, stored
  as base64(iv ‖ tag ‖ ciphertext)), `sha256` / `sha512`, `hmacSha256`, `safeEqual`, `signToken` /
  `verifySignedToken`, `randomToken` / `randomCode` (`crypto.randomInt`) / `randomHexCode`, `ed25519Sign` /
  `ed25519Verify` / `generateEd25519KeyPair`, `signDocument` / `verifyDocument` (Ed25519 over `canonicalStringify`).
  `CryptoModule.forRoot()` gives a global `CryptoService` that reads `ENCRYPTION_KEY` and `HMAC_KEY` (or the names
  passed) on first use, so a service only needs the keys it uses.
- **`crypto/password`** (optional peer `argon2`): `hashPassword` / `verifyPassword`, argon2id for passwords, OTPs
  and backup codes. There is no bcrypt; a non-argon2 hash never matches.
- **`crypto/seal`** (optional peer `libsodium-wrappers`): `sealAnonymous` (crypto_box_seal).

## Ordering (`@vritti/api-sdk/ordering`)

Every user-ordered list stores a fractional-indexing **order key** instead of a position number, so a move writes one
row whatever the view filtered or paged. `fractional-indexing` ships as ES modules only and is bundled into this
subpath (`noExternal` in `tsup.config.ts`); consumers never import it.

- **Column**: `orderKeyColumn()` from `@vritti/api-sdk/drizzle-pg-core` — `text COLLATE "C"`, so Postgres sorts keys
  byte by byte. Compare in code with `compareKeys` (`<` / `>`), never `localeCompare`.
- **Lists**: a new row takes `appendKey(scopeKeys)`; a drag sends a `MoveDto` (`{ id, anchorId, type: 'BEFORE' | 'AFTER' }`, `MoveTypeValues`) and the
  repository writes `moveToKey(wholeScope, move)` to that one row. Pass the **whole** scope (every sibling), never the
  rows a view showed.
- **Order over time** (rules that hold for periods, one per owner at a time — sourcing rules): `placeRule` /
  `removeRule` / `reorderOverTime` return a `TimelineChange` (`inserts`, `updates`, `deletes`) and only ever change
  the acting owner's rules; `orderOn` / `positionOn` read the order on a day (positions are computed, never stored);
  `nextOrderChange` is a drag's default end; `keyForPeriod` keeps an owner's key or sends a newcomer last.
- **Re-spacing**: writes never check key length. `respaceKeys(keys)` maps a scope's keys to fresh, evenly spread
  ones in the same order (shared keys stay shared); only an admin re-spacing run uses it.
- **Existing rows**: `src/ordering/order-key.sql` is the `order_key(n)` function a data migration pastes in as
  `pg_temp.order_key`, uses, and drops — never a lasting database object.
