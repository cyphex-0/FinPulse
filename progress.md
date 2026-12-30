# FinPulse — Implementation Progress & Session Handover

> **Public-Repo Secret Warning:** Never write real email addresses, OAuth client IDs/secrets, session signing keys, encryption keys, tokens, or private keys into this file or any tracked repository file.

---

## Phase 0: Project Foundation, Tooling, Architecture & Environment Baseline

- **Status:** Completed (all CLI verification checks passing; manual browser/PWA verification pending user execution)
- **Completion Date:** 2026-12-29
- **Toolchain Verified:** Node.js `v24.21.0`, npm `11.19.0`, pnpm `12.29.0` (repo standardized on `npm`), Git `2.55.0.windows.5`

### 1. Summary of Everything Set Up

- Initialized Git repository on `main` with strict public-repo `.gitignore` ignoring `.agent/`, `.agents/`, `prompt.md`, local env/secret files (`.env*`, `.dev.vars*`), `.wrangler/`, `dist/`, `coverage/`, `.vitest/`, Playwright artifacts, and `node_modules/`.
- Kept `skills-lock.json` tracked (reproducible skill manifest, zero secrets).
- Created sanitized environment variable templates (`.dev.vars.example`, `.env.example`) listing placeholder variable names only.
- Configured single unified package (`package.json`, `package-lock.json`) with Vite 8, React 19, Tailwind CSS v4, TypeScript `~6.0.3` strict, Hono v5 (ESM), `@cloudflare/vite-plugin`, Wrangler, Drizzle ORM/Kit, Zod v4, `jose`, Dexie.js v4, Chart.js, `vite-plugin-pwa` (`injectManifest`), Vitest 5, `@cloudflare/vitest-plugin`, Playwright (devDependency only), ESLint 10, Prettier, and `@hono/cli`.
- Added minimal Hono API Worker answering `GET /api/health` (`{ status: 'ok', service: 'finpulse', timestamp }`, `Cache-Control: no-store`), structured JSON error handling, JSON `404` for unknown `/api/*` paths, and `env.ASSETS.fetch()` fallback.
- Configured `wrangler.jsonc` with current `compatibility_date: "2026-12-29"`, Workers Logs + Traces observability enabled, Workers Static Assets SPA routing (`not_found_handling: "single-page-application"`, `run_worker_first: ["/api/*"]`, `binding: "ASSETS"`), and local D1 binding (`DB` -> `finpulse-local` with zeroed placeholder `database_id`).
- Built blank installable PWA shell with custom `injectManifest` Service Worker (`cleanupOutdatedCaches()`, `precacheAndRoute`, `skipWaiting()`, `clientsClaim()`, `NavigationRoute` denylist `[/^\/api\//, /^\/assets\//]`), generated PNG icons (`180x180`, `192x192`, `512x512`, `512x512` maskable) + SVG favicon, and an offline-safe `vite:preloadError` reload guard (cooldown-limited, never reloads while offline).
- Added route-scoped `public/_headers` with no conflicting `Cache-Control` on `/*`: revalidating `/sw.js`, `/manifest.webmanifest`, `/`, and `/index.html`; immutable caching on `/assets/*`; security headers on `/*`; explicitly **no `Cross-Origin-Opener-Policy: same-origin`**.
- Implemented automated Drizzle → D1 `PRAGMA` rewrite utility (`scripts/lib/rewrite-d1-pragmas.ts` + CLI `scripts/rewrite-d1-pragmas.ts`) rewriting `PRAGMA foreign_keys = OFF/0/false` to `PRAGMA defer_foreign_keys = ON;` and warning on `ON DELETE CASCADE`, tested against a synthetic table-rebuild fixture.
- Executed ephemeral local D1 `db.batch()` benchmark (`scripts/bench-d1-batch.ts`) using Wrangler's `getPlatformProxy` with an isolated temp dir (cleaned up automatically in `finally`).
- Added starter least-privilege GitHub Actions CI workflow (`.github/workflows/ci.yml`) running install, typegen, lint, format check, strict type-check, PRAGMA check, unit + Worker tests, production build, and `wrangler deploy --dry-run`.
- Zero domain database tables, accounting formulas, Google OAuth logic, sync endpoints, or feature UI screens were built (strictly Phase 0 scope).

### 2. Key Directories, Files & Architectural Conventions

| Path | Responsibility & Convention |
| :--- | :--- |
| `src/client/` | Browser-only React 19 + Tailwind v4 app (`main.tsx`, `App.tsx`, `index.css`, `preload-guard.ts`). Never imports `cloudflare:*`, `drizzle-orm`, or `hono`. |
| `src/client/sw.ts` | Custom Service Worker (`injectManifest`), isolated under `tsconfig.sw.json` (`WebWorker` lib only) and client-scoped via Vite's `applyToEnvironment`. |
| `src/worker/` | Cloudflare Worker Hono v5 API (`index.ts`, empty `db/schema.ts`). Typed exclusively via generated `CloudflareBindings` (`worker-configuration.d.ts`). Never imports DOM or browser-only libs (`dexie`, `chart.js`, `react`, `workbox-*`). |
| `src/shared/` | Runtime-neutral shared Zod schemas & contracts (`health.ts`). Zero DOM, Worker, DB, or UI imports. |
| `public/` | Static PWA assets: `_headers`, `favicon.svg`, `icons/*.png`. |
| `scripts/` | Node 24 native-TS utilities (`rewrite-d1-pragmas.ts`, `lib/rewrite-d1-pragmas.ts`, `bench-d1-batch.ts`) and `generate-icons.mjs`. |
| `tests/unit/` | Node-environment Vitest tests (`rewrite-d1-pragmas.test.ts`, `preload-guard.test.ts`). |
| `tests/worker/` | Real `workerd` runtime Vitest tests via `@cloudflare/vitest-plugin` (`health.test.ts`). |
| `wrangler.jsonc` | Source of truth for Worker bindings, observability, Static Assets, and D1 config. Run `npm run cf-typegen` after every binding edit. |
| `tsconfig.*.json` | Split strict configs (`client`, `sw`, `worker`, `node`) with `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`, `noEmit`. `tsconfig.worker.json` sets `"types": []` so `@cloudflare/workers-types` never overrides `worker-configuration.d.ts`. |
| `eslint.config.mjs` | ESLint 10 flat config with `strictTypeChecked`, React Hooks/Refresh rules, Prettier integration, and `no-restricted-imports` enforcing client/SW/Worker/shared boundaries. |
| `.github/workflows/ci.yml` | Starter public-repo CI (`permissions: { contents: read }`, zero secrets required). |

**Key Architectural Conventions Locked In:**
- **Stay on Wrangler (`wrangler.jsonc`) + `@cloudflare/vite-plugin@~1.72.4`** (see Caveats below regarding v2.x).
- **Hono v5 ESM-only:** Never pass `undefined` to `c.json()`. Keep routes chained to preserve `AppType` RPC inference.
- **Generated bindings only:** Never hand-write `Env`. Always use `CloudflareBindings` from `worker-configuration.d.ts` via `npm run cf-typegen`.
- **Zod `>= 4.5.0`** (`4.6.7` installed) for reduced Worker heap usage.
- **Client/Worker Vite Environment API isolation:** `vite-plugin-pwa` plugins are mapped with `applyToEnvironment: (env) => env.name === 'client'`, confirmed zero SW/browser-lib leakage into `dist/finpulse/index.js`.
- **Edge Headers:** Never set `Cache-Control` on `/*`; never set `Cross-Origin-Opener-Policy: same-origin` (preserves Phase 12 Google popup OAuth).

### 3. Resolved Package Versions & Test Runtime (`package-lock.json`)

| Package | Resolved Version | Role / Note |
| :--- | :--- | :--- |
| `vite` / `@vitejs/plugin-react` | `8.4.6` / `6.4.0` | Vite 8 (Rolldown + Oxc) + React plugin |
| `react` / `react-dom` | `19.3.1` / `19.3.1` | Frontend UI runtime |
| `tailwindcss` / `@tailwindcss/vite` | `4.3.5` / `4.3.5` | Utility styling |
| `typescript` | `6.0.3` | Pinned `~6.0.3` for `typescript-eslint@8.79.0` (`>=4.8.4 <6.1.0`) |
| `@types/node` | `24.19.5` | Matches Node `v24.21.0` |
| `hono` / `@hono/zod-validator` / `@hono/cli` | `5.0.6` / `0.9.3` / `1.0.1` | ESM-only Worker router, validator, headless CLI |
| `@cloudflare/vite-plugin` | `1.72.4` | Pinned `~1.72.4` for `wrangler.jsonc` compatibility |
| `wrangler` | `4.177.0` | Local D1/types/dry-run CLI |
| `drizzle-orm` / `drizzle-kit` | `0.45.4` / `0.31.11` | SQLite ORM + migrations generator |
| `zod` | `4.6.7` | Runtime validation (`>= 4.5.0`) |
| `jose` | `6.3.1` | Web Crypto JWT/JWKS |
| `dexie` / `dexie-react-hooks` | `4.4.7` / `4.4.0` | Client IndexedDB store |
| `chart.js` / `react-chartjs-2` | `4.6.4` / `6.0.2` | Offline canvas charting |
| `vite-plugin-pwa` / `workbox-*` | `2.0.0` / `7.4.1` | `injectManifest` PWA + Workbox modules |
| `vitest` | `5.1.2` | Multi-project (`unit` + `worker`) runner |
| `@cloudflare/vitest-plugin` | `1.13.2` | Active `workerd` Vitest integration (replaces legacy `@cloudflare/vitest-pool-workers`) |
| `@playwright/test` | `1.66.1` | Installed devDependency only (no browser launched in Phase 0) |
| `eslint` / `typescript-eslint` / `prettier` | `10.17.0` / `8.79.0` / `3.10.3` | Strict flat-config lint & formatting |

- `@cloudflare/workers-types` is **not** in `package.json` (present transitively via `wrangler`/`miniflare`, ignored by `tsconfig.worker.json` via `"types": []`).
- `@cloudflare/vitest-pool-workers` is **not** installed.

### 4. Local D1 `db.batch()` Benchmark & Locked Chunk Size

Executed via `npm run bench:d1` (Node `v24.21.0`, ephemeral Miniflare/D1 temp directory, simple parameterized `INSERT` statements of 56 bytes SQL / 3 bound params):

| Batch Size | Elapsed (ms) | ms / Statement | Inserted Rows | Status |
| :--- | :--- | :--- | :--- | :--- |
| 50 | `32.28` | `0.6456` | 50 | `ok` |
| 100 | `32.98` | `0.3298` | 100 | `ok` |
| 250 | `59.86` | `0.2394` | 250 | `ok` |
| 500 | `61.57` | `0.1231` | 500 | `ok` |

- **Locked Safe Batch Chunk Size for Phase 4:** **`50` statements per `db.batch()`** (conservative margin for D1 Free `10 ms` Worker CPU budget, rollback scope, and payload size; counts as 1 D1 query per batch; stays well inside 100 KB SQL and 100 bound params per statement).

### 5. CLI Verification Results

| Command / Check | Result | Notes |
| :--- | :--- | :--- |
| `npm install` | PASS | Zero peer-dependency conflicts (no `--force` / `--legacy-peer-deps`) |
| `npm run cf-typegen` | PASS | Generated `worker-configuration.d.ts` (`DB`, `ASSETS`) |
| `npm run lint` | PASS | 0 errors, 0 warnings |
| `npm run format:check` | PASS | All matched files formatted |
| `npm run typecheck` | PASS | `client`, `sw`, `worker`, and `node` tsconfigs all exit 0 |
| `npm run db:pragmas:check` | PASS | Clean exit 0 (0 migrations present yet) |
| `npm test` | PASS | 3/3 test files, 9/9 tests (`unit`: 6/6, `worker` in `workerd`: 3/3) |
| `npx hono request /api/health src/worker/index.ts` | PASS | HTTP 200 JSON, `cache-control: no-store` |
| `npm run bench:d1` | PASS | All 4 batch sizes succeeded; temp dir cleaned up |
| `npm run build` | PASS | Worker `41.65 kB` (`11.85 kB` gzip); client precache 14 entries (`248.51 KiB`); `sw.js`, `manifest.webmanifest`, `_headers`, icons in `dist/client/`; zero browser-lib leaks in `dist/finpulse/index.js` |
| `npx wrangler deploy --dry-run` | PASS | `40.68 KiB` / `11.50 KiB` gzip upload; `env.DB` + `env.ASSETS`; 15 asset files |
| `npx --yes js-yaml .github/workflows/ci.yml` | PASS | Valid YAML (exit 0) |
| `git check-ignore` + secret regex scan | PASS | `.agent/`, `.agents/`, `prompt.md`, `.env`, `.dev.vars`, `.wrangler/`, `dist/`, `node_modules/` ignored; `skills-lock.json` trackable; 44 non-ignored files scanned, 0 secret/email hits |

### 6. Known Caveats & Hooks Ready for Phase 1

- **`@cloudflare/vite-plugin` pinned to `~1.72.4`:** Version `2.x` dropped `wrangler.jsonc` support and requires migrating to `cf` 1.0 (`cloudflare.config.ts`). Do not bump to `2.x` unless a `cf` 1.0 migration is explicitly approved.
- **TypeScript pinned to `~6.0.3`:** `typescript-eslint@8.79.0` caps peer support at `<6.1.0`; revisit TypeScript `7.x` once native `typescript-eslint` support ships.
- **Wrangler `cf` banner:** Wrangler 4.177 prints an informational banner suggesting `cf` 1.0; harmless (can silence locally with `WRANGLER_HIDE_BANNER=true`).
- **Vite 8 + `vite-plugin-pwa` SW build warning:** `inlineDynamicImports` deprecation notice appears harmlessly during SW bundling (`sw.js` generates cleanly); watch future `vite-plugin-pwa` releases.
- **npm 11 `install-scripts` warning:** `npm install` warns about 5 unreviewed postinstall scripts (`workerd`, `esbuild` versions); all runtime/build/test commands succeeded cleanly on this machine.
- **Vitest `@cloudflare/vitest-plugin` pitfall:** Auto-injects `nodejs_compat` in tests. Compatibility date `2026-12-29` enables `nodejs_compat` & `nodejs_compat_v2` by default on Cloudflare (`>= 2026-08-04`).
- **Hooks ready for Phase 1:**
  - `src/worker/db/schema.ts` is wired in `drizzle.config.ts` (output dir `./drizzle`, matching `wrangler.jsonc` `migrations_dir`).
  - `npm run db:generate` automatically runs `drizzle-kit generate && node scripts/rewrite-d1-pragmas.ts --write`.
  - `src/shared/` is ready for pure domain primitives (integer paisa, BDT manual `৳` formatter, `Asia/Dhaka` timezone calendar helpers, safe calculator parser, shared Zod schemas).
  - `src/client/sw.ts` already handles `SKIP_WAITING` messages cleanly for Phase 2's update toast.
  - `src/worker/index.ts` exports `AppType` for future Hono RPC typing if desired.
  - Production D1 database ID remains a zeroed placeholder until Phase 13 deployment.

---

## Phase 1: Core Data Schema, Domain Primitives & Exact Monetary Utilities

- **Status:** Completed (all CLI verification checks passing; zero UI/browser changes in this phase)
- **Completion Date:** 2026-12-29
- **TDD Approach:** Vertical Red → Green slices across 7 pre-agreed public seams with worked literal assertions, `fake-indexeddb` for Dexie v4 in Node, and real `workerd` D1 via `@cloudflare/vitest-plugin` `readD1Migrations`/`applyD1Migrations`.

### 1. Summary of Everything Implemented

- Built pure, runtime-neutral shared domain primitives (`src/shared/`) using exact `BigInt` intermediate math (zero floating-point drift, zero DOM/Worker/DB/UI imports):
  - Shared constants and `SYNC_ENTITY_ORDER` (14 synced tables in topological parent-before-child order).
  - Signed safe integer-paisa monetary helpers (`parseTakaToPaisa`, `tryParseTakaToPaisa`, `addPaisa`, `subPaisa`, `sumPaisa`, `absPaisa`, `dividePaisaHalfUp`, `percentOfPaisa`, `assertSafePaisa`, `isSafePaisa`) rejecting `NaN`, `±Infinity`, floats, and overflow, normalizing `-0 → 0`, rounding half-up (symmetric half away from zero).
  - Manual-prefix BDT formatter (`formatBdt`) avoiding `Intl.NumberFormat(..., { currency: 'BDT' })` completely; formats integer digit groups with `en-US` (`western`) or `en-IN` (`lakh_crore`), hides `.00` on whole Taka by default, always displays 2 decimals for fractional paisa, places `-` strictly before `symbol` (`-৳1,234`).
  - `Asia/Dhaka` default calendar & timezone utilities (`utcToLocalDate`, `utcToLocalMonthKey`, `utcToLocalTimeHHMM`, `daysInMonth`, `clampDayToMonth`, `remainingDaysInMonth`, `addDaysToLocalDate`, `addMonths`, `prevMonth`, `nextMonth`, `compareMonthKeys`, `enumerateMonths`, `enumerateCompletedMonths`, `getLastCompletedMonths`, `getIsoWeekKey`, `getRecurringCycleKey`, `listScheduledDatesInMonth`).
  - Zero-`eval` recursive-descent inline calculator expression parser (`evaluateExpressionToPaisa`) using exact `BigInt` rational arithmetic (`{ num, den }` reduced via `gcd`), supporting `+`, `-`, `*`, `/`, parentheses, decimals, unary `+`/`-`, length cap (`200`), paren depth cap (`32`), strict character allowlist, half-up rounding to integer paisa, and structured error codes.
  - Zod v4 (`4.6.7`) validation schemas using v4-current `error:` and `.int()` APIs across the uniform sync envelope, all 14 synced entities, `syncedSnapshotV1Schema`, `deviceLocalStateSchema`, `normalizeTags`, `validateSplitGroup`, and `validateCategoryDepth`.
  - Pure starter seed factories (`createDefaultPreferences`, `createStarterCategories`, `createStarterWallets`, `ensureGeneralSubCategory`) — never auto-inserted on DB open or cloud restore.
- Built mirrored **D1 Drizzle SQLite schema** (`src/worker/db/schema.ts`, zero Postgres types, zero `ON DELETE CASCADE`) covering all 14 synced tables plus 2 server-only tables (`sync_state`, `drive_credentials`), with `CHECK` constraints, `snake_case` SQL columns mapped 1-to-1 to `camelCase` JS/Zod/Dexie properties, JSON `TEXT` columns for arrays (`preset_amounts_paisa`, `dismissed_review_months`, `tags`), composite `(sync_seq, id)` + `(deleted_at)` indexes on every synced table, composite `(..., deleted_at)` lookup indexes on D1, unique partial index on `transactions(recurring_rule_id, recurring_cycle_key)`, unique index on `recurring_occurrences(rule_id, cycle_key)`, and unique index on `monthly_goals(month_key)`.
- Generated split D1 migrations: `drizzle/0000_supreme_omega_red.sql` (schema DDL, 64 statements) and `drizzle/0001_seed_sync_state.sql` (idempotent `INSERT OR IGNORE` initializing `sync_state` row `id = 1, current_seq = 0`).
- Built mirrored **Dexie.js v4 local schema** (`src/client/db/index.ts`, `DEXIE_DATABASE_NAME = 'finpulse'`, `DEXIE_SCHEMA_VERSION = 1`) with 14 synced `EntityTable` stores + device-local-only `localState`.
- Added `fake-indexeddb@6.2.9` strictly to `devDependencies` (plus `tests/unit/fake-indexeddb.d.ts` so `tsconfig.node.json` stays free of DOM globals).
- Updated `vitest.config.ts` to load `./drizzle` via `readD1Migrations()` into the `worker` project as `TEST_MIGRATIONS`.
- Zero auth endpoints, zero sync network/outbox code, zero Phase 3 accounting formulas, and zero UI views were built (strictly Phase 1 scope).

### 2. Exact Modules & Files Created / Updated

| Path | Responsibility |
| :--- | :--- |
| `src/shared/constants.ts` | Schema version, confirmed defaults, `SYNC_ENTITY_ORDER` |
| `src/shared/money.ts` | Exact `BigInt`-backed signed integer-paisa math & parsing |
| `src/shared/format.ts` | Manual-prefix BDT formatter (`western` / `lakh_crore`) |
| `src/shared/calendar.ts` | `Asia/Dhaka` timezone conversion, clamping, completed months, `cycleKey` & recurrence scheduling |
| `src/shared/calculator.ts` | Zero-`eval` exact rational recursive-descent parser |
| `src/shared/schema.ts` | Zod v4 entity schemas, sync envelope, invariants, snapshot v1 & local-state schemas |
| `src/shared/seeds.ts` | Pure starter preference/category/wallet factories & `ensureGeneralSubCategory` |
| `src/shared/index.ts` | Barrel re-exporting all shared modules incl. `health.ts` |
| `src/worker/db/schema.ts` | 16 Drizzle SQLite tables (14 synced + `sync_state` + `drive_credentials`) & `SYNCED_TABLES` registry |
| `drizzle/0000_supreme_omega_red.sql` | Generated D1 DDL (16 tables, indexes, `CHECK` constraints, zero `ON DELETE CASCADE`) |
| `drizzle/0001_seed_sync_state.sql` | Custom idempotent seed initializing `sync_state (id=1, current_seq=0)` |
| `src/client/db/index.ts` | Dexie v4 `FinPulseDatabase` class & `createFinPulseDb(name?, options?)` factory |
| `vitest.config.ts` | Wired `readD1Migrations('./drizzle')` into `worker` test project |
| `tests/unit/money.test.ts` | 7 unit tests for integer-paisa helpers |
| `tests/unit/format.test.ts` | 6 unit tests for BDT formatter |
| `tests/unit/calendar.test.ts` | 8 unit tests for TZ rollover, leap-year clamping, `D_rem`, `cycleKey` & scheduling |
| `tests/unit/calculator.test.ts` | 6 unit tests incl. rational exactness, errors, injection rejection, zero-`eval` source check |
| `tests/unit/schema-and-seeds.test.ts` | 5 unit tests for Zod invariants, `debt_movement`, splits, depth, Bengali UTF-8, seeds |
| `tests/unit/dexie-schema.test.ts` | 3 Dexie v4 tests via `fake-indexeddb` (15 tables, single-col active indexes, unique constraints w/ `null`s) |
| `tests/unit/fake-indexeddb.d.ts` | Scoped ambient types keeping `tsconfig.node.json` free of `DOM` lib |
| `tests/worker/d1-schema.test.ts` | 3 `workerd` D1 tests (`sync_state`, `CHECK`/unique/partial-unique, Bengali UTF-8, `EXPLAIN QUERY PLAN`) |

### 3. Locked Schema, Utility & Domain Contracts

- **Locked `transactions.kind` / `debt_entries` Contract (5 Kinds):**
  - `TRANSACTION_KINDS = ['expense', 'income', 'transfer', 'balance_adjustment', 'debt_movement']`.
  - `expense` / `income`: `totalAmountPaisa > 0`, `targetWalletId === null`, `sourceDebtEntryId === null`, `subCategoryId` required unless `isSplit === true` (`null` when split); `tuitionStudentId` allowed on `income` only; `recurringRuleId` & `recurringCycleKey` allowed on `expense` only (paired non-null or both null).
  - `transfer`: `totalAmountPaisa > 0`, distinct non-null `targetWalletId`, `subCategoryId === null`, `isSplit === false`.
  - `balance_adjustment`: signed non-zero `totalAmountPaisa`, `subCategoryId === null`, `targetWalletId === null`, `sourceDebtEntryId === null`, `isSplit === false`.
  - `debt_movement`: signed non-zero `totalAmountPaisa` (negative = outflow from `walletId`, positive = inflow into `walletId`), **required non-null `sourceDebtEntryId`**, `subCategoryId === null`, `targetWalletId === null`, `isSplit === false`. Cashflow-isolated from Income, Expense, and Spending Limits in Phase 3 while visible in History Ledger with jump-to-Contact link.
  - `debt_entries.linked_transaction_id` holds the real SQL FK `REFERENCES transactions(id)` (topological push order: `transactions` #9 → `debtEntries` #13). `transactions.source_debt_entry_id` is intentionally an indexed nullable metadata column **without** a reverse SQL FK to prevent circular FKs. `old_existing_due` enforces `walletId === null && linkedTransactionId === null`.
- **Dexie vs D1 Indexing Contract (IndexedDB `null` Compound Trap Avoided):**
  - **D1 SQLite** keeps composite `(..., deleted_at)` indexes: `transactions(date, deleted_at)`, `(wallet_id, deleted_at)`, `(sub_category_id, deleted_at)`, `(tuition_student_id, deleted_at)`, `debt_entries(contact_id, deleted_at)`, `category_reallocations(month_key, deleted_at)`.
  - **Dexie v4** omits `deletedAt` from active-row compound indexes because IndexedDB excludes records where any key part is `null`. Active-row lookups use single-column indexes (`date`, `walletId`, `subCategoryId`, `tuitionStudentId`, `contactId`, `monthKey`) with `.filter(r => r.deletedAt === null)`. Standalone `deletedAt` indexes strictly soft-deleted Trash rows.
  - `[syncSeq+id]` is indexed on all 14 synced tables in both D1 and Dexie (`syncSeq` is always `>= 0` integer, `id` always non-null string).
  - `&[recurringRuleId+recurringCycleKey]` in Dexie enforces uniqueness on non-null pairs while skipping normal `null` rows (verified in `fake-indexeddb`).
  - Zero boolean fields are indexed in Dexie.
- **Dexie v4 Database & Exact Table Names (`DEXIE_DATABASE_NAME = 'finpulse'`, `DEXIE_SCHEMA_VERSION = 1`):**
  - 14 synced tables (matching `SYNC_ENTITY_ORDER`): `appPreferences`, `categories`, `wallets`, `contacts`, `tuitionStudents`, `savingsGoals`, `monthlyGoals`, `recurringRules`, `transactions`, `transactionSplits`, `quickTemplates`, `recurringOccurrences`, `debtEntries`, `categoryReallocations`.
  - 1 device-local-only table (never synced, never exported): `localState` (keyed by `'key'`).
- **Server-Only D1 Tables (Excluded from Dexie & Sync):**
  - `sync_state`: single row (`CHECK (id = 1)`, `CHECK (current_seq >= 0)`), initialized by `0001_seed_sync_state.sql` to `(id = 1, current_seq = 0, updated_at = '1970-01-01T00:00:00.000Z')`.
  - `drive_credentials`: single row (`CHECK (id = 1)`), stores `encrypted_refresh_token`, `encryption_iv`, `key_version`, `scope`, `drive_folder_id`, `last_backup_at`, `last_backup_file_id`, `last_backup_checksum`, `created_at`, `updated_at`.
- **Weekly `cycleKey` Contract:** Anchored scheduled local date `YYYY-MM-DD` (stepped by `±7 × k` days from `anchorDate`, never `YYYY-MM`). `monthly` = `YYYY-MM`, `quarterly` = `YYYY-Q[1-4]`, `yearly` = `YYYY`. Auxiliary `getIsoWeekKey(localDate)` provided for display labels (`YYYY-Www`).
- **Starter Defaults (Pure Factories Only):** `currencySymbol: '৳'`, `groupingMode: 'western'`, `hideWholeDecimals: true`, `timezone: 'Asia/Dhaka'`, `presetAmountsPaisa: [2000, 3000, 5000, 10000]`, `microLeakageThresholdPaisa: 5000`, `microLeakageMode: 'want_only'`, `showAllTimeSavingsOnHome: false`, `includeDirectRepaymentsInMonthlySavings: false`, `dailyCheckInEnabled: true`, `dailyCheckInTime: '22:00'`, `upcomingBillReminderDays: 3`, `tuitionReminderEnabled: true`, `weeklyBackupReminderEnabled: true`, `theme: 'system'`, `DEFAULT_NECESSITY: 'essential'`, `"General"` sub-category convention under all 4 starter parents (`মানিব্যাগ` default On-Budget wallet, `bKash` On-Budget, `Savings Wallet` Off-Budget `savings`).

### 4. CLI Verification Results

| Command / Check | Result | Notes |
| :--- | :--- | :--- |
| `npm install --save-dev fake-indexeddb` | PASS | Added `fake-indexeddb` to `devDependencies` (zero peer conflicts) |
| `npm run db:generate` + `--custom --name seed_sync_state` | PASS | 16 tables generated; `0000_supreme_omega_red.sql` + `0001_seed_sync_state.sql` |
| `npm run db:pragmas:check` | PASS | `filesScanned: 2, filesAffected: 0`, zero `ON DELETE CASCADE` warnings |
| Ephemeral `wrangler d1 migrations apply finpulse-local --local --persist-to <tmp>` | PASS | 64 + 2 SQL statements applied cleanly; `table_count: 16`; `sync_state` = `(1, 0, '1970-01-01T00:00:00.000Z')`; temp dir deleted |
| `npm run lint` | PASS | 0 errors, 0 warnings (Zod v4 `error:` / `.int()` clean) |
| `npm run format:check` | PASS | All matched files formatted with Prettier |
| `npm run typecheck` | PASS | `cf-typegen` + `client`, `sw`, `worker`, and `node` tsconfigs all exit 0 |
| `npm test` | PASS | 10/10 test files, 47/47 tests (`unit`: 41/41, `worker` in `workerd`: 6/6) in `2.62s` |
| `EXPLAIN QUERY PLAN` (`d1-schema.test.ts`) | PASS | Confirmed `idx_transactions_sync_seq_id` index usage on `(sync_seq, id)` pull query |
| `npm run build` | PASS | Worker `41.65 kB` (`11.85 kB` gzip); client precache 14 entries (`248.54 KiB`); `sw.js` generated |
| Worker bundle leak check (`Select-String` on `dist/finpulse/index.js`) | PASS | `False` — zero `dexie`, `fake-indexeddb`, `chart.js`, `workbox`, or `react-dom` leakage |

### 5. Known Caveats & Hooks Ready for Phases 2, 3 & 4

- **Zod v4 strict lint note:** `@typescript-eslint/no-deprecated` flags Zod v3-style `message:` and `.int().safe()`. Always use `error:` and `.int()` going forward.
- **`fake-indexeddb` typing:** `tests/unit/fake-indexeddb.d.ts` intentionally shadows `fake-indexeddb`'s DOM-dependent declarations inside `tsconfig.node.json` so Node scripts remain DOM-free.
- **No `delete` cascading on D1 or Dexie:** Domain deletes set `deletedAt` ISO strings; hard purge (30-day Trash) must always run children before parents.
- **Hooks for Phase 2 (Auth & App Shell):**
  - Reuse `formatBdt` inside the Privacy Mask display primitive (`src/shared/format.ts`).
  - Use `DEFAULT_TIMEZONE`, `utcToLocalMonthKey`, `prevMonth`, `nextMonth` for the top-bar Month Switcher (`YYYY-MM`).
  - Store device-local auth/profile/privacy state in Dexie `localState` (`localState` keys match `deviceLocalStateSchema`).
- **Hooks for Phase 3 (Accounting Engine):**
  - Consume `src/shared/` types, `sumPaisa`/`addPaisa`/`subPaisa`/`dividePaisaHalfUp`, `remainingDaysInMonth`, `enumerateMonths`, `getLastCompletedMonths`, and `listScheduledDatesInMonth` directly.
  - Handle `kind === 'debt_movement'` explicitly: route into `NetLendingOutflow_M` (On-Budget) or Off-Budget direct repayment rules (PRD L157 toggle `includeDirectRepaymentsInMonthlySavings` / Payable withdrawal) — never into `TotalIncome_M`, `OnBudgetIncome_M`, `OnBudgetExpense_M`, or Spending Limits.
  - Exclude `deletedAt !== null` from all calculations.
- **Hooks for Phase 4 (Sync Engine):**
  - Iterate `SYNC_ENTITY_ORDER` strictly; use `SYNCED_TABLES` registry in `src/worker/db/schema.ts`.
  - Increment `sync_state` (`id = 1`) as the first statement of each accepted D1 `db.batch()` chunk (max **`50` statements** locked in Phase 0), stamping conditional LWW upserts with the updated `current_seq`.
  - Pull using `(sync_seq, id)` composite index with continuation token `(snapshotSeq, tableIndex, lastSeq, lastId)`; update Dexie `localState.lastSyncedSeq` atomically only after final page completes.
  - Handle `transactions` unique partial index `(recurring_rule_id, recurring_cycle_key)` and `recurring_occurrences` unique `(rule_id, cycle_key)` conflicts by adopting the winning server record and dropping the duplicate locally.
  - Phase 11 JSON backup envelopes can embed `syncedSnapshotV1Schema` (`schemaVersion: 1`) verbatim.

---

## Phase 2: Single-User Authentication, Allowlist & Offline-Resilient App Shell

- **Status:** Completed (all CLI verification checks passing; manual browser/PWA verification pending user execution)
- **Completion Date:** 2026-12-29

### 1. Summary of Everything Implemented

- **Fail-Closed Worker Auth API (Hono v5 ESM + `jose` v6 + Web Crypto):**
  - Added `secrets.required` in `wrangler.jsonc` strictly for Phase 2 auth bindings (`ALLOWED_EMAIL`, `SESSION_JWT_SECRET`, `GOOGLE_CLIENT_ID`). Verified `npm run cf-typegen`, `npm test`, `npm run build`, and `npx wrangler deploy --dry-run` all pass cleanly with **no `.dev.vars` file on disk** (safe for public-repo GitHub Actions CI).
  - Implemented Google ID-token verification (`RS256` pinned, Google JWKS via `createRemoteJWKSet` lazily cached, injectable `JWTVerifyGetKey` for offline tests), validating `iss` (`https://accounts.google.com` / `accounts.google.com`), `aud`, numeric `exp`, strict boolean `email_verified === true`, and case-insensitive exact match against `ALLOWED_EMAIL` using SHA-256 + `crypto.subtle.timingSafeEqual()`.
  - Issued `HS256`-pinned signed session JWTs (`iss: 'finpulse'`, `aud: 'finpulse-web'`, `jti: crypto.randomUUID()`, 7-day TTL) in `finpulse_session` cookie (`HttpOnly; SameSite=Lax; Path=/; Max-Age=604800`). `Secure` is strictly `true` everywhere except plain `http://` on loopback dev hosts (`localhost`, `127.0.0.1`, `[::1]`) derived strictly from `c.req.url` (never forwarded headers).
  - Re-verifies `ALLOWED_EMAIL` on every authenticated request so rotating the allowlisted email immediately revokes existing sessions.
  - Enforced **default-deny fail-closed middleware** (`defineMiddleware` from `hono/handler`) across `/api/*`: only `GET /api/health`, `POST /api/auth/google`, `POST /api/auth/logout`, and `GET /api/auth/session` stay public. All other `/api/*` paths (including `GET /api/auth/me` and unknown paths) return JSON `401` when unauthenticated; authenticated unknown `/api/*` paths return JSON `404`. All auth and private responses emit `Cache-Control: no-store`.
  - Added exact-origin check on `POST /api/auth/google` and `POST /api/auth/logout` when an `Origin` header is supplied (defense-in-depth CSRF protection without breaking CLI/`app.request()` calls).
- **Offline Session Survival & Offline Sign-Out Guard:**
  - Stores only non-sensitive display identity (`{ email, displayName, pictureUrl, signedInOnce: true }`) in Dexie `localState` (`cachedProfile`). Never stores session JWTs or ID tokens in `localStorage`, `sessionStorage`, or Dexie.
  - When previously signed in (`signedInOnce === true`), offline states or expired cloud session cookies **never lock out** the app shell or local tabs; an expired online cookie surfaces a calm non-blocking re-auth banner strictly for cloud actions with an inline renewal dialog.
  - `Sign Out` is guarded while offline (button disabled + explanatory copy) and never clears `cachedProfile` if `POST /api/auth/logout` fails or throws, preventing accidental offline lockout.
- **Responsive App Shell, Persistent Top Bar & Stub Routes:**
  - Built Mobile (`< 768px`) fixed 5-tab bottom bar (`Home`, `History`, `Analytics`, `Wallets`, `More`) with `min-h-[56px]` touch targets and `env(safe-area-inset-bottom)` padding, and Desktop/Tablet (`>= 768px`) collapsible left sidebar (`w-60` expanded / `w-[68px]` icon rail; tablet defaults collapsed, desktop defaults expanded, persisted in `finpulse:sidebar-collapsed`).
  - Built persistent top bar with `MonthSwitcher` (`< MMM YYYY >`, canonical `YYYY-MM` anchored in `Asia/Dhaka` and synced to `?month=YYYY-MM`), extensible 4-state `SyncBadge` slot (stubbed cleanly to `Online` / `Offline` / `Re-auth needed` until Phase 4), Privacy Mask toggle button, and Quick Search trigger (`/`).
  - Built clean Operate-mode `SignInView` (dynamic lazy GIS script loader reading `VITE_GOOGLE_CLIENT_ID`, graceful unconfigured/offline/403/401 states, offline continue path) and 5 stubbed tab routes (`Home`, `History`, `Analytics`, `Wallets`, `More / Settings`). `More / Settings` includes live Theme picker, Privacy Mask toggle + labeled sample preview (`৳12,500` ↔ `****`), Account & Offline Access status, and Keyboard Shortcuts list.
- **Theme System, Typography, Icons & Privacy Mask Core:**
  - Tailwind v4 semantic light/dark design tokens (`system` / `light` / `dark`), pre-paint inline script in `index.html` preventing FOWT, dynamic `<meta name="theme-color">` (`#f8fafc` / `#0b1120`), `color-scheme`, `tabular-nums`, Bengali font stack fallback, `prefers-reduced-motion`, authored single-stroke SVG icon set (`Icons.tsx`, zero emojis as icons), and `web-design-guidelines` static review fixes (`role="presentation"` modal backdrops, `max-h-[85vh] overflow-y-auto`, `scroll-margin-top`, `inert` on disabled GIS button, `aria-haspopup`/`aria-expanded` on search trigger, safe-area top padding).
  - Persisted Privacy Mask core store (Dexie `localState` key `privacyMaskEnabled` + synchronous `finpulse:privacy-mask` boot mirror), `<MoneyAmount />` reusable display primitive (`****` with `aria-label="Amount hidden"`, never leaking numeric values), and `useDocumentTitle` / `formatSafeDocumentTitle`.
- **Desktop Keyboard Shortcut Framework:**
  - Deduplicated single `window` `keydown` listener inside `KeyboardShortcutsProvider` backed by `Map<ShortcutKey, Set<ShortcutEntry>>` supporting `n`, `i`, `t`, `/`, `p`, and `Escape`.
  - Strictly ignores keystrokes inside `input`, `textarea`, `select`, `contenteditable`, `[role="textbox"]`, and descendants, plus ignores `Ctrl`/`Meta`/`Alt` modifier combos (`allowInEditable` opt-in defaults strictly to `false`). Wired `P` → Privacy Mask, `/` → Quick Search placeholder dialog, `Esc` → close active dialog, and `N`/`I`/`T` → non-intrusive Phase-target feedback toast.
- **Non-Disruptive Service Worker Update Toast:**
  - Switched `vite.config.ts` `registerType` from `'autoUpdate'` to `'prompt'` and removed eager top-level `self.skipWaiting()` from `src/client/sw.ts` (keeping `clientsClaim()` and the `SKIP_WAITING` message listener). Verified `dist/client/sw.js` contains only 1 `skipWaiting` reference (inside the message listener). Added `SwUpdateToast` (`role="status"`, `aria-live="polite"`) with **Reload** / **Later** controls positioned above the mobile bottom bar.
- **Out of Scope (Zero premature features):** Zero sync APIs (Phase 4), zero Drive `drive.file` code exchange (Phase 12), zero PIN lock overlay (Phase 11), zero accounting math or feature forms (Phases 3–10).

### 2. Key Files & Exports

| Path | Key Exports / Responsibility |
| :--- | :--- |
| `src/shared/auth.ts` | `SESSION_COOKIE_NAME`, `SESSION_TTL_SECONDS`, `MIN_SESSION_SECRET_BYTES`, Zod v4 auth request/response schemas |
| `src/worker/auth/security.ts` | `normalizeEmail`, `timingSafeEqualStrings`, `sanitizePictureUrl`, `isAllowedOrigin`, `resolveCookieSecurity`, `validateAuthConfig` |
| `src/worker/auth/google.ts` | `verifyGoogleIdToken` (`jose` `jwtVerify` + JWKS + strict `email_verified === true` + constant-time allowlist) |
| `src/worker/auth/session.ts` | `signSessionJwt`, `verifySessionJwt`, `getSessionCookie`, `setSessionCookie`, `clearSessionCookie` |
| `src/worker/auth/middleware.ts` | `AppEnv`, `PUBLIC_API_ROUTES`, `createRequireAuthMiddleware` (Hono v5 `defineMiddleware`) |
| `src/worker/auth/routes.ts` | `createAuthRoutes` (`POST /google`, `POST /logout`, `GET /session`, `GET /me`) |
| `src/worker/index.ts` | `createApp(options?)`, default Worker export, `AppType` |
| `src/client/storage/local-state.ts` | `LOCAL_STATE_KEYS`, `UI_MIRROR_KEYS`, `getAppDb`, `readLocalState`, `writeLocalState`, `deleteLocalState`, `getOrCreateDeviceId` |
| `src/client/auth/AuthProvider.tsx` & `auth-context.ts` | `AuthProvider`, `useAuth`, `AuthStatus`, `AuthContextValue`, offline session survival & offline Sign-Out guard |
| `src/client/auth/google-gsi.ts` | `getConfiguredGoogleClientId`, `loadGoogleIdentityScript` (lazy, non-blocking GIS loader) |
| `src/client/theme/ThemeProvider.tsx`, `theme-context.ts`, `theme-store.ts` | `ThemeProvider`, `useTheme`, `resolveTheme`, `parseThemePreference`, `THEME_COLOR_HEX` |
| `src/client/privacy/PrivacyMaskProvider.tsx`, `privacy-context.ts`, `privacy-store.ts` | `PrivacyMaskProvider`, `usePrivacyMask`, `useDocumentTitle`, `createPrivacyStore`, `formatMaskedAmount`, `formatSafeDocumentTitle`, `PRIVACY_MASK_TEXT` |
| `src/client/components/MoneyAmount.tsx` | `<MoneyAmount paisa format className maskLabel as />` (mandatory primitive for all future UIs) |
| `src/client/month/MonthProvider.tsx`, `month-context.ts`, `month-state.ts` | `MonthProvider`, `useMonth`, `resolveInitialMonthKey`, `stepMonthKey`, `formatMonthLabel`, `applyMonthToSearch` |
| `src/client/shortcuts/KeyboardShortcutsProvider.tsx`, `shortcuts-context.ts`, `shortcut-registry.ts` | `KeyboardShortcutsProvider`, `useShortcuts`, `useShortcut`, `createShortcutRegistry`, `isEditableEventTarget`, `normalizeShortcutKey` |
| `src/client/pwa/sw-update-store.ts` & `src/client/components/SwUpdateToast.tsx` | `swUpdateStore`, `createSwUpdateStore`, `<SwUpdateToast />` |
| `src/client/components/SyncBadge.tsx` | `<SyncBadge status pendingCount labelOverride detailText onAction />` (4-state Phase 4 slot) |
| `src/client/components/MonthSwitcher.tsx`, `QuickSearchTrigger.tsx`, `GoogleSignInButton.tsx`, `SignInView.tsx`, `Icons.tsx` | Top-bar controls, Sign-In screen, single-stroke SVG icon library |
| `src/client/routes/route-config.ts` & `StubViews.tsx` | `APP_ROUTES`, `resolveRouteId`, `getRouteDefinition`, `<RouteContent />` |
| `src/client/shell/AppShell.tsx` | `<AppShell activeRoute onNavigate syncBadgeOverride pinOverlaySlot />` |
| `tests/worker/auth.test.ts` & `tests/worker/health.test.ts` | 13 `workerd` tests covering allowlist, unverified email, token failures, loopback/HTTPS cookies, CSRF origin, session rotation, logout, default-deny 401/404 |
| `tests/unit/month-state.test.ts`, `privacy-store.test.ts`, `shortcut-registry.test.ts`, `theme-and-sw.test.ts` | 13 new unit tests (54 total unit tests) |

### 3. Auth Environment Variable Placeholders (Zero Real Values)

- **Worker secrets** (`wrangler.jsonc` `secrets.required` + `.dev.vars.example`): `ALLOWED_EMAIL`, `SESSION_JWT_SECRET` (min 32 UTF-8 bytes), `GOOGLE_CLIENT_ID`. *(Phase 12 will add `GOOGLE_CLIENT_SECRET` and `DRIVE_TOKEN_ENCRYPTION_KEY`.)*
- **Client build-time public var** (`.env.example` → `.env.local`): `VITE_GOOGLE_CLIENT_ID`.

### 4. CLI Verification Results

| Command / Check | Result | Notes |
| :--- | :--- | :--- |
| `DEV_VARS_EXISTS` | `False` | Confirmed zero `.dev.vars` on disk (matches CI) |
| `npm run cf-typegen` | PASS | Emitted `ALLOWED_EMAIL`, `SESSION_JWT_SECRET`, `GOOGLE_CLIENT_ID` into `CloudflareBindings` |
| `npm run typecheck` | PASS | `client`, `sw`, `worker`, and `node` tsconfigs all exit 0 |
| `npm run lint` | PASS | 0 errors, 0 warnings (`defineMiddleware`, Zod v4 `z.number()`, `react-refresh` clean) |
| `npm run format:check` | PASS | All matched files formatted with Prettier |
| `npm test` | PASS | 15/15 test files, 70/70 tests (`unit`: 54/54, `worker` in `workerd`: 16/16) in `3.63s` |
| `npx hono routes src/worker/index.ts` | PASS | Confirmed all 5 routes registered (`health`, `auth/google`, `auth/logout`, `auth/session`, `auth/me`) |
| `npx hono request /api/health src/worker/index.ts` | PASS | HTTP 200 JSON, `cache-control: no-store` |
| `npm run build` | PASS | Worker `272.82 kB` (`65.81 kB` gzip); client precache 14 entries (`513.18 KiB`); `sw.js` generated |
| Worker bundle leak check (`dist/finpulse/index.js`) | PASS | `WORKER_LEAK=False` (zero `dexie`, `fake-indexeddb`, `chart.js`, `workbox`, `react-dom`) |
| `SW_SKIP_OCCURRENCES` (`dist/client/sw.js`) | PASS | `1` (strictly inside `SKIP_WAITING` listener; zero eager top-level `skipWaiting()`) |
| `npx wrangler deploy --dry-run` | PASS | `266.43 KiB` / `63.86 KiB` gzip upload; 15 asset files; exit 0 with zero `.dev.vars` |
| Secret hygiene regex scan | PASS | 106 non-ignored files scanned, `SECRET_HITS=0` |
| `web-design-guidelines` static review | PASS | Found & fixed backdrop `role="presentation"`, dialog max-height scroll, `scroll-margin-top`, `inert` on disabled GIS button, `aria-haspopup`/`aria-expanded`, safe-area top padding |

### 5. Known Caveats & Extension Hooks for Phases 3–12

- **Harmless `wrangler`/`vitest` missing-secret warning:** When `.dev.vars` is absent (e.g., CI / clean clone), Wrangler/Vitest prints `[vpw:warn] Missing required secrets: ALLOWED_EMAIL, SESSION_JWT_SECRET, GOOGLE_CLIENT_ID.` — expected behavior from `secrets.required`, exit code remains `0`.
- **Hono v5 API note:** `createMiddleware` from `hono/factory` is deprecated in Hono v5; use `defineMiddleware` from `hono/handler` for all new middleware.
- **Zod v4 strict lint note:** `z.number().finite()` is deprecated in Zod v4 (`z.number()` rejects non-finite numbers by default).
- **Safe client-side `localStorage` mirrors:** Only `finpulse:theme`, `finpulse:privacy-mask`, and `finpulse:sidebar-collapsed` are mirrored to `localStorage` for zero-flicker paint. Never store auth tokens, emails, or financial data in `localStorage`.
- **Extension Hooks Ready:**
  - **Phase 3 (Accounting Engine):** Pure `src/shared/` modules remain untouched and runtime-neutral.
  - **Phase 4 (Sync Engine):** Pass live `syncBadgeOverride` (`SyncBadgeProps`: `synced` / `syncing` / `offline` / `error`, `pendingCount`, `onAction`) into `<AppShell />`; all new `/api/sync/*` endpoints automatically inherit default-deny cookie auth middleware from `src/worker/index.ts`.
  - **Phases 5–9 (Feature UIs & Drawers):** Replace stub views inside `src/client/routes/StubViews.tsx`; bind `useShortcut('n' | 'i' | 't' | '/' | 'Escape', ...)` inside feature providers; consume `useMonth()` for canonical `YYYY-MM`; **render EVERY monetary figure through `<MoneyAmount />`** (and browser tab amounts via `useDocumentTitle`).
  - **Phase 11 (PIN Lock Overlay):** Mount full-screen lock overlay cleanly into `<AppShell pinOverlaySlot={...} />`; sync `appPreferences.theme` into `ThemeProvider` once synced settings arrive in Phase 5/11.
  - **Phase 12 (Google Drive OAuth `drive.file`):** Keep Drive OAuth code-exchange routes separate under `/api/drive/*` (automatically guarded by Phase 2 cookie middleware) without coupling to `finpulse_session` cookie login; append `GOOGLE_CLIENT_SECRET` and `DRIVE_TOKEN_ENCRYPTION_KEY` to `wrangler.jsonc` `secrets.required`.

---

## Phase 3: Pure Accounting & Calculation Engine (Test-First Core)

- **Status:** Completed (all CLI verification checks passing; pure headless engine — zero UI/browser changes in this phase)
- **Completion Date:** 2026-12-29
- **TDD & Review Workflow:** Strict vertical Red → Green slices across 7 pre-agreed public seams using exact integer-paisa worked literals (PRD Journeys 1, 3, 4, 5 and hand-verified invariants), followed by a two-axis parallel `code-review` pass (**Standards** + Fowler 12-smell baseline, and **Spec** against `implementation_plan.md` §2.2 & `finpulse-prd-v1-1.md`) pinned to commit `063db24`. All actionable findings were fixed and covered by regression tests before final CLI verification.

### 1. Summary of Everything Implemented

- Built a 100% pure, deterministic, side-effect-free, runtime-neutral calculation engine under `src/shared/accounting/` (re-exported via `src/shared/index.ts`), guarded by ESLint `src/shared/**/*.ts` `no-restricted-imports` purity rules:
  - Zero IndexedDB I/O, zero network/sync calls, zero React/UI imports, zero `new Date()` / `Date.now()` / `Math.random()` / `eval` / `new Function` calls (`todayLocalDate` is always passed explicitly via `AccountingClockOptions`).
  - All monetary values operate strictly in signed safe integer paisa with `BigInt` intermediate arithmetic for percentages, ceiling/floor divisions, spike detection, and rational runway ratios (normalizing `-0` to `0`).
  - Soft-deleted records (`deletedAt !== null`) are filtered out once in `normalizeSnapshot` across all 12 snapshot collections.

### 2. Modules, Public Interfaces & Key Return Types (`src/shared/accounting/`)

| Path | Public Functions / Key Return Types |
| :--- | :--- |
| `src/shared/accounting/types.ts` | `AccountingSnapshot`, `AccountingPreferencesInput`, `AccountingClockOptions`, `BalanceAsOf`, `WalletBalance`, `ContactDebtBalance`, `NetWorthSummary`, `LendingOutflowBreakdown`, `SavingsFlowBreakdown`, `SavingsConservationCheck`, `MonthlyCashflowAndSavings`, `SavingsLedgerRow`, `ReservedBillItem`, `OverdueBillItem`, `SafeToSpendSummary`, `PriorMonthOverspendStatus`, `OverspendBadgeDescriptor`, `SpendingAlertTier`, `MonthlySpendingLimitSummary`, `BudgetStreaksSummary`, `SpendingLimitsAndStreaksResult`, `EmergencyRunwaySummary`, `SinkingFundItem`, `SinkingFundsSummary`, `ExpandedExpenseLine`, `EffectiveCategoryCap`, `CategoryBreakdownNode`, `EssentialVsWantSummary`, `MicroLeakageSummary`, `TopExpenseItem`, `DailyTrendPoint`, `WalletSpendingItem`, `MomComparison`, `ConsecutiveOverspendCallout`, `MonthlyAnalyticsSummary`, `GoalBarStatus`, `MultiMonthTrendPoint`, `MultiMonthTrendSummary`, `TuitionStatus`, `TuitionStudentBoardItem`, `TuitionBoardSummary`, `MonthlyAccountingSummary`, `FullAccountingState` |
| `src/shared/accounting/normalize.ts` | `normalizeSnapshot`, `monthOf`, `monthEndDate` (reuses `clampDayToMonth`), `resolveAsOfDate`, `compareAscii`, `ratioToRoundedNumber`, `percentRatio`, `ceilDivBigInt`, `expandExpenseLines` |
| `src/shared/accounting/ledger-and-balances.ts` | `computeWalletBalances`, `computeNetWorth`, `computeMonthlyCashflowAndSavings`, `computeSavingsLedger` (plus shared `buildMonthlyTimeline`, `computeNetWorthFromNormalized`, `mapTimelineToSavingsLedger`, `createZeroMonthlyCashflow`) |
| `src/shared/accounting/recurring-and-safe-to-spend.ts` | `computeSafeToSpend` (plus `computeSafeToSpendFromNormalized`) |
| `src/shared/accounting/limits-and-streaks.ts` | `computeSpendingLimitsAndStreaks` (plus `buildLimitsFromTimeline`, `computeStreaksFromTimelines`, `createNoLimitSummary`) |
| `src/shared/accounting/savings-health.ts` | `computeEmergencyRunway`, `computeSinkingFunds` (plus `*FromNormalized`) |
| `src/shared/accounting/analytics-and-tuition.ts` | `UNCATEGORIZED_CATEGORY_KEY`, `computeCategoryCaps`, `computeMonthlyAnalytics`, `computeMultiMonthTrend`, `computeTuitionBoard` (plus `computeMultiMonthTrendFromTimelines` & `*FromNormalized`) |
| `src/shared/accounting/index.ts` | `computeMonthlySummary`, `computeFullAccountingState`, plus barrel re-exports of all public functions & types |
| `src/shared/index.ts` | Added `export * from './accounting';` |

### 3. Exact Invariants Verified (`tests/unit/accounting-*.test.ts`)

- **Wallets & Net Worth (Seam 1):** `openingBalancePaisa` validated via `assertSafePaisa`; mid-timeline wallet introduction; soft-deleted wallets excluded; archived wallets retained; `OnBudgetTotal`, `LiquidSavingsBalance`, `InvestmentsBalance`, `TotalWealthSavings`, `BaseNetWorth`, and `NetWorthWithDebt = BaseNetWorth + TotalReceivablesOutstanding - TotalPayablesOutstanding`.
- **Formulas 1 & 5 + Conservation Identity (Seam 2):**
  - PRD Journeys 1, 3, and 5 verified to the exact paisa.
  - Backdated Month 1 expense cascading Month 2 rollover and closing balance dynamically.
  - `OnBudgetIncome_M` vs `OffBudgetIncome_M` vs `TotalIncome_M`; `Balance Adjustment` and `debt_movement` excluded from income/expense/limits.
  - Symmetric `On-Budget ↔ Savings` and `On-Budget ↔ Investment` (incl. matured DPS/FDR); `Savings ↔ Investment` leaves `NetSavings_M` and `TotalWealthSavings` unchanged.
  - Direct `Off-Budget Income` increments `TotalIncome_M`, `SavedThisMonth_M`, `TotalWealthSavings`, and `SavingsRate_M = 100%` without touching `OnBudgetBalance_M`.
  - On-Budget transfer fees count in `OnBudgetExpense_M`; Off-Budget transfer fees/charges reduce `WithdrawnThisMonth_M` and `TotalWealthSavings` without inflating `OnBudgetExpense_M`.
  - `Off-Budget Balance Adjustments` reconcile directly into `TotalWealthSavings`; exact `conservation.reconciliationDriftPaisa === 0` (including Off-Budget `containerType === 'spending'` transfers to/from wealth containers).
  - Formula 1 `closingOnBudgetBalancePaisa === Σ onBudgetWalletBalances(monthEnd(M))` verified across mixed `expense`, `income`, `transfer` (incl. soft-deleted endpoint skip parity), `balance_adjustment`, and `debt_movement`.
  - PRD L157 receivable repaid directly into Off-Budget Savings: toggle OFF vs ON + per-entry `countsTowardMonthlySavings` override; Payable repaid from Off-Budget Savings counts in `WithdrawnThisMonth_M`; negative `savingsRatePercent` verified.
- **Formula 2 — Safe to Spend (Seam 3):** Both `reserve_manual` and `auto_deduct` pending occurrences (materialized and unmaterialized scheduled) reserve; `paid`, `skipped`, linked-tx matches, soft-deleted rules (even with pending occurrence), and `isPaused === true` rules (both unmaterialized and existing `pending`) are excluded; `Weekly` 4–5x occurrences; `Quarterly`/`Yearly` due-month-only isolation; Feb 28/29 clamping; overdue prior-month `pending` bills excluded from `SafeToSpend_M` and returned in `overduePriorMonthBills`; negative `SafeToSpend_M` never clamped.
- **Formulas 3 & 4 + Dual Streaks (Seam 4):** PRD Journey 4 (`full`, `partial`, `fresh_start`, `pending_review`, pre-next-month `none`, backdated Month 1 cascade); unset-month overspend expiration (`expired`); `Carried > BaseLimit` no double-spill (`absorbedOverflowPaisa` exposed); `EffectiveLimit = 0` (`0` spend → `on_track`, `1` paisa → `overspent`); `D_rem >= 1` inclusive; exact `BigInt` floor for `SafeDailySpend`; exact `BigInt` tiered alerts (`<80%`, exact `80%`, exact `100%`, `>100%`); independent closed-month `withinSpendingLimitStreak` and `metSavingsTargetStreak` skipping unset months.
- **Formula 6 — Runway & Sinking Funds (Seam 5):** Both strictly anchored to `LiquidSavingsBalance` (NOT `InvestmentsBalance`); Runway averages last 3 completed months with `Essential > 0` using exact rational `BigInt` division (`null` when 0 qualifying months), optional `totalWealthRunwayMonths` footnote, excludes Off-Budget charges and `Want` split lines; Sinking Funds exclude `isArchived === true` pots, allow negative `unallocatedSavingsPaisa` with `isOverAllocated` warning, compute inclusive `remainingMonths = max(1, targetIdx - currentIdx + 1)` and exact `BigInt` ceiling `monthlyRequiredPaisa`.
- **Category Reallocations, Analytics & Trends (Seam 6):** Uncapped sub-category guard (`monthlyCapPaisa === null && incoming === 0 && outgoing === 0` keeps `effectiveCapPaisa === null` and `isOverspent === false`); single-month reallocations revert automatically in `M+1`; split receipt (`৳500 + ৳300`) counted once at receipt level (`receiptCount`, `top5Expenses`) and split at line-item level (`categoryBreakdown`, `essentialVsWant`, `microLeakage`); Micro-Leakage `want_only` `<= 5000` default vs `all` toggle; Daily Trend exact `BigInt` spike check `referenceLine > 0 && amount > 0 && 2n * BigInt(amount) > 3n * BigInt(referenceLine)` (boundary verified: `1500` vs `1501` on `1000` line, plus `0` limit); Wallet-Wise spending; MoM delta % (`null` when prev `0`); cached 2+ consecutive month sub-category overspend callout; 6M/1Y trends handling empty snapshots and months `< M_0` with zero flows.
- **Tuition & Orchestrator (Seam 7):** Dynamic `UNPAID → PARTIAL → PAID → PARTIAL → UNPAID` across create/edit/delete of linked `Income` (including direct Off-Budget Savings tuition deposits & overpaid `remainingPaisa === 0`); archived student visibility preserves historical months (`archivedFromMonth`) while keeping unarchived students (`isArchived: false`) visible even with stale `archivedFromMonth` and hiding `isArchived: true && archivedFromMonth: null`; `computeMonthlySummary` and `computeFullAccountingState` run cleanly on empty snapshots and `monthKey < M_0` without throwing (single shared snapshot normalization & timeline pass).

### 4. Code-Review Fixes Applied (Pinned vs `063db24`)

- Fixed `computeMonthlySummary` / `computeFullAccountingState` throw on empty snapshots or `monthKey < M_0` (reuses `createZeroMonthlyCashflow` / `createNoLimitSummary` + shared `norm`, `timeline`, `limitsTimeline`, `computeNetWorthFromNormalized`, `mapTimelineToSavingsLedger`, `computeMultiMonthTrendFromTimelines`).
- Fixed Off-Budget `containerType === 'spending'` transfer drift by treating `Off-Budget ('spending') ↔ Savings/Investment` as saving/withdrawal (`reconciliationDriftPaisa === 0`).
- Fixed soft-deleted transfer endpoint parity so both `computeWalletBalances` and `buildMonthlyTimeline` skip transfers if either endpoint wallet is absent from `walletsById`.
- Fixed `computeTuitionBoardFromNormalized` check order (`!student.isArchived || (archivedFromMonth !== null && monthKey < archivedFromMonth)`).
- Applied Standards cleanups: `assertSafePaisa` on wallet opening balances; reused `clampDayToMonth` for `monthEndDate` & daily trend dates; `compareAscii` instead of `localeCompare` on ISO dates/IDs; renamed `isWealthContainer` → `getWealthContainerType`; typed `asOfDate: LocalDate`; consolidated container accumulators via `ContainerPair` + `addToContainer`; cached `computeCategoryCapsFromNormalized` inside `buildConsecutiveOverspendCallouts`; replaced `\u0000` string key in `recurring-and-safe-to-spend.ts` with nested `Map<string, Set<string>>` and removed dead `occurrenceByKey`; converted `neutralizationMode` pass 2 to `switch`; extracted `UNCATEGORIZED_CATEGORY_KEY`; removed duplicate `overspendPaisa` alias in favor of `rawOverspendPaisa`.

### 5. CLI Verification Results

| Command / Check | Result | Notes |
| :--- | :--- | :--- |
| `npm run lint` | PASS | 0 errors, 0 warnings |
| `npm run format:check` | PASS | All matched files formatted with Prettier |
| `npm run typecheck` | PASS | `cf-typegen` + `client`, `sw`, `worker`, and `node` tsconfigs all exit 0 |
| `npm test` | PASS | **22/22 test files, 96/96 tests** (`unit`: 80/80 incl. 26 new Phase 3 tests across 7 files, `worker` in `workerd`: 16/16) in `4.82s` |
| `npm run build` | PASS | Worker `272.82 kB` (`65.81 kB` gzip); client precache 14 entries (`513.20 KiB`) |
| Worker bundle leak check (`dist/finpulse/index.js`) | PASS | `WORKER_LEAK=False` |
| Purity & secret scan (`src/shared/accounting/`, `tests/unit/accounting-*.ts`) | PASS | `CLOCK_OR_EVAL_HITS=False`, `SECRET_HITS=False` |

### 6. Edge-Case Clarifications & Integration Notes for Phases 5–10

- **Confirmed Edge Defaults:** (1) Paused recurring rules exclude both unmaterialized scheduled dates and existing `pending` occurrences from `SafeToSpend_M`; (2) Sinking Fund `remainingMonths` is inclusive `max(1, targetIdx - currentIdx + 1)`; (3) Daily Trend `isSpike` uses exact `BigInt` `2n * amount > 3n * referenceLine` when `referenceLine > 0`; (4) Archived Sinking Funds (`isArchived === true`) are excluded from `totalAllocatedPaisa` / `UnallocatedSavings`.
- **`introducedOpeningBalancePaisa` in Hero Breakdown (Phases 9–10):** `closingOnBudgetBalancePaisa` equals `openingRolloverPaisa + introducedOpeningBalancePaisa + onBudgetIncomePaisa - onBudgetExpensePaisa - netTransfersToOffBudgetPaisa - netLendingOutflowPaisa + onBudgetBalanceAdjustmentsPaisa`. Render `introducedOpeningBalancePaisa` explicitly whenever `> 0` (e.g., mid-timeline wallet added) so the breakdown sums cleanly.
- **`neutralizedAmountPaisa` vs `absorbedOverflowPaisa` (Phases 8–10):** When `Carried > BaseLimit`, `overspendBadge.neutralizedAmountPaisa` holds the carried deficit (`RawOverspend_{M-1}`), while month `M`'s `absorbedOverflowPaisa` exposes the excess beyond `BaseLimit` that did not double-spill into `M+2`.
- **Defensive Reconciliation Fields:** `unlinkedDebtMovementOutflowPaisa` and `otherOffBudgetDebtDeltaPaisa` are `0` in all standard Phase 7 workflows; surface a data-integrity warning if ever non-zero.
- **Unmaterialized Prior-Month Recurring Rules (Phase 8):** `overduePriorMonthBills` reports materialized `pending` prior-month occurrences. Phase 8's app-open materializer creates occurrences per `(ruleId, cycleKey)` so past unpaid bills always surface cleanly in the Review Ritual & Reminders.
- **Single Source of Truth Rule:** Phases 5–10 UI components **must** import calculations exclusively from `src/shared/accounting` (via `src/shared`) — never duplicate balance, rollover, Safe to Spend, neutralization, streak, runway, sinking fund, analytics, or tuition status math in React components. Use `rawOverspendPaisa` (the single canonical field on `MonthlySpendingLimitSummary`).

---

## Phase 4: Offline-First Bi-Directional Sync Engine & Conflict Protocol

- **Status:** Completed (all CLI verification checks passing; manual browser/PWA sync UI verification pending user execution)
- **Completion Date:** 2026-12-29
- **TDD & Review Workflow:** Vertical Red → Green slices across shared contracts, real `workerd` D1 endpoints, `fake-indexeddb` outbox & coordinator, and 3-device (`Device A`, `Device B`, `Device C`) end-to-end convergence, followed by a parallel two-axis `code-review` pass (**Standards** + **Spec** pinned to commit `ac0e63f`). All HIGH/MEDIUM findings and targeted Standards cleanups were fixed and locked down with regression tests.

### 1. Sync Endpoints & Protocol Summary (`/api/sync/*`)

All `/api/sync/*` endpoints inherit Phase 2's default-deny fail-closed cookie auth middleware (`401` when unauthenticated/expired, `Cache-Control: no-store`). `POST` endpoints also enforce Phase 2's `isAllowedOrigin()` CSRF check (`403` on cross-origin `Origin`).

| Endpoint | Purpose & Key Contract |
| :--- | :--- |
| `POST /api/sync/push` | Zod v4-validated batch push (`<= 196` records/HTTP request = 4 chunks × 49 records). Normalizes ISO timestamps to fixed 24-char millisecond UTC (`YYYY-MM-DDTHH:mm:ss.sssZ`), clamps future timestamps `> serverNow + 5 min` (`wasClockClamped: true`), sorts via shared `sortPushRecordsTopologically` (14-table `SYNC_ENTITY_ORDER`, `categories` parents before sub-categories, `transactions` non-fee parents before linked fee children, isolating cycles). Validates category depth `<= 2` using LWW-effective links and blocks reparenting existing roots that have children. Executes D1 `db.batch()` chunks capped at Phase 0's locked **`50` statements** (`1` atomic `UPDATE sync_state SET current_seq = current_seq + 1 ... RETURNING current_seq` + up to `49` conditional `ON CONFLICT(id) DO UPDATE ... WHERE excluded.updated_at > updated_at OR (excluded.updated_at = updated_at AND excluded.device_id > device_id)`). Skips `sync_state` bump when every item in a chunk is an idempotent retry or stale loser. Handles duplicate `(ruleId, cycleKey)` on `recurringOccurrences` & recurring `transactions` and `monthlyGoals.monthKey` with first-writer-committed-on-server wins (`unique_conflict` + `canonicalRecord`), deferring in-batch unique losers until after commit so rejected owners never emit phantom canonical records. Retries `UNIQUE` races up to 2×; bisects non-`UNIQUE` FK/constraint failures so poison-pill rows reject individually while valid siblings commit. Emits explicit `stale_conflict` outcomes for duplicate `(table, id)` losers in the same request. |
| `GET /api/sync/pull` | Captures `snapshotSeq` from `sync_state` (`id = 1`). Returns `resetRequired: true` when `sinceSeq > snapshotSeq` OR mid-pagination `decoded.snapshotSeq > currentSeq` (D1 Time Travel PITR rollback safety). First page per table queries `WHERE sync_seq > ?1 AND sync_seq <= ?2 ORDER BY sync_seq ASC, id ASC LIMIT ?3`; continuation pages omit the redundant `sync_seq > ?1` predicate and query strictly `WHERE (sync_seq, id) > (?1, ?2) AND sync_seq <= ?3 ORDER BY sync_seq ASC, id ASC LIMIT ?4`. Base64url opaque token carries `{ fromSeq, snapshotSeq, tableIndex, lastSeq, lastId }` (UTF-8 safe, Zod-validated; `400` on tamper). Bulk commits sharing one `syncSeq` paginate with zero skipped rows. |
| `POST /api/sync/purge` | Explicit maintenance endpoint (never auto-run on boot; Phase 11 invokes it). Enforces `retentionDays >= 30` (default `30`, max `3650`). Deletes child-before-parent with `NOT EXISTS` FK guards (repeatable passes for nested `transactions` linked-fee chains and `categories` parent/sub-category chains). Breaks the mutual `debt_entries` ↔ `debt_movement` `transactions` reference cycle cleanly by allowing expired `debt_entries` deletion when referencing `transactions` are also expired (`deleted_at <= cutoffIso`), while preserving active and `< 30d` linked pairs. |

### 2. Canonical Client Mutation/Outbox Helper API (MANDATORY for Phases 5–12)

All synced table writes across Phases 5–12 **MUST** route through **`src/client/sync/outbox.ts`** (never call `db.<table>.put/delete` directly on synced tables):

| Export | Behavior |
| :--- | :--- |
| `putSyncedRecord(table, draft)` | Single atomic Dexie `rw` tx: resolves `deviceId` outside tx, preserves `createdAt`/`syncSeq` on update (`0` on create), stamps normalized `updatedAt` & `deviceId`, validates via `SYNC_ENTITY_SCHEMAS[table].parse()`, writes `localState` key `dirty:<table>:<id>` with fresh `mutationToken = crypto.randomUUID()`, emits debounced sync trigger. |
| `putSyncedRecordsBatch(ops)` | Atomic multi-table write (e.g., split receipts, transfers + linked fees, debt entry + `debt_movement`). Rolls back completely on any unique/validation error. |
| `softDeleteSyncedRecord(table, id)` / `softDeleteSyncedRecordsBatch(refs)` | Sets `deletedAt = nowIso`, bumps `updatedAt` + `mutationToken`, keeps row recoverable for Undo Toast & 30-day Trash. |
| `restoreSyncedRecord(table, id)` | Sets `deletedAt = null`, bumps `updatedAt` + `mutationToken`. |
| `markAllSyncedRecordsDirty()` | Validates & stamps every row across all 14 synced tables dirty with fresh `mutationToken`s (**Phase 11 Backup Full Replace hook**). |
| `purgeExpiredLocalTombstones(retentionDays = 30)` | Mirrors server purge in child-before-parent order inside one `rw` tx; skips dirty/unpushed rows and active/`< 30d` referenced rows (breaks `debtEntries` ↔ expired clean `transactions` cycle identically to server). |
| `createSyncOutbox(db, options)` | Injectable factory for unit/multi-device testing with isolated `fake-indexeddb` stores. |

- **Storage Note:** Keeps `DEXIE_SCHEMA_VERSION = 1` unchanged. Outbox pointers live in `localState` under `dirty:<table>:<id>` (`DirtyOutboxEntry`: `{ table, id, updatedAt, mutationToken, rejectedToken?, rejectedReason?, rejectedMessage? }`). `deviceLocalStateSchema` (`src/shared/schema.ts`) now also includes `lastSyncedAt` and `bootstrapCompleted`.
- **Same-ms In-Flight Protection:** Coordinator clears dirty flags, writes `syncSeq`/clamped timestamps, or adopts `stale_conflict`/`unique_conflict` ONLY if `currentDirty.mutationToken === pushed.mutationToken`. On `unique_conflict`, executes atomic delete-losing-UUID → put-canonical **without** overwriting a dirty winning UUID.
- **Poison-Pill Outbox Guard:** Rejected records keep local data intact and record `rejectedToken = mutationToken`. Auto-triggers (`launch`, `online`, `visibility`, `debounce`) skip looping on that token while syncing all valid records; manual **"Sync Now"** / **"Retry"** or a local edit retries it.

### 3. Bootstrap Completion Hook (CRITICAL for Phase 5 Onboarding)

- **`useSyncBootstrap()`** (from `src/client/sync/sync-context.ts`) returns `{ completed, isBootstrapping, fetchedCount, currentTable }`.
- `lastSyncedSeq = snapshotSeq`, `lastSyncedAt`, and `bootstrapCompleted = true` commit atomically **only after** the final pull page (`hasMore === false`) succeeds.
- **Phase 5 Onboarding Gate:** Never launch the 4-step starter-wallet Onboarding Wizard while `bootstrap.isBootstrapping === true` or before `bootstrap.completed === true` when online (prevents duplicate starter wallets from racing Journey 6 fresh-device restore!).

### 4. Key Files Created / Updated

| Path | Responsibility |
| :--- | :--- |
| `src/shared/sync.ts` | Batch/skew/retention constants, Zod v4 sync schemas, `normalizeUtcIso`, `clampFutureTimestamp`, `compareLww`, shared `sortPushRecordsTopologically`, base64url pull token codec, `SyncBadgeSnapshot` / `SyncBootstrapState` |
| `src/shared/schema.ts` & `src/shared/index.ts` | Added `lastSyncedAt` & `bootstrapCompleted` to `deviceLocalStateSchema`; re-exported `./sync` |
| `src/worker/sync/table-registry.ts` | Declarative 14-table column/serialization/unique-key registry (verified 1-to-1 against Drizzle `SYNCED_TABLES`) |
| `src/worker/sync/push.ts`, `pull.ts`, `purge.ts`, `routes.ts` | Hono v5 sync handlers (batched unique lookups, LWW-effective category depth & reparent guard, poison-pill bisection, snapshot-bounded `(sync_seq, id)` pull, `resetRequired`, 30-day purge, CSRF origin guard) |
| `src/worker/index.ts` | Mounted `.route('/api/sync', createSyncRoutes(options))` under fail-closed auth middleware |
| `src/client/storage/local-state.ts` | Added `lastSyncedSeq`, `lastSyncedAt`, `bootstrapCompleted`, `DIRTY_OUTBOX_PREFIX`, and `getBrowserLocalStorage()` |
| `src/client/sync/api-types.ts` & `api-client.ts` | Typed errors (`SyncAuthError`, `SyncHttpError`, `SyncNetworkError`), injectable `SyncFetchFn`, `createSyncApiClient` (`same-origin`, `no-store`) |
| `src/client/sync/outbox.ts` | Canonical transactional outbox gateway & default singleton exports |
| `src/client/sync/coordinator.ts` | Single-flight state machine (triggers, coalescing, `<= 49` chunking, backoff w/ half-jitter, `401` pause + resume, `ZodError` fail-fast, 4-state badge) |
| `src/client/sync/sync-context.ts` & `SyncProvider.tsx` | React context (`useSync`, `useSyncBootstrap`), auth-gated triggers, online/visibility listeners |
| `src/client/components/SyncBadge.tsx` & `SyncStatusControl.tsx` | Exact `"Sync Error — Tap to Retry"` copy, responsive mobile compact labels, accessible popover (`role="dialog"`, `Esc`/outside-click close, narrow-viewport safe `w-[min(18rem,calc(100vw-1.5rem))]`) |
| `src/client/auth/auth-context.ts`, `AuthProvider.tsx`, `shell/AppShell.tsx`, `App.tsx` | Added `markSessionExpired()`, wired live `SyncProvider`, `SyncStatusControl`, and controlled inline re-auth dialog |
| `tests/unit/sync-*.test.ts` & `tests/worker/sync-*.test.ts` | Shared contracts, `createSyncApiClient`, outbox/coordinator, real `workerd` D1 API + schema drift + `EXPLAIN QUERY PLAN`, and 3-device E2E convergence tests |

### 5. CLI Verification & `EXPLAIN QUERY PLAN` Results

| Command / Check | Result | Notes |
| :--- | :--- | :--- |
| `npx hono routes src/worker/index.ts` | PASS | Registered `/api/sync/push`, `/api/sync/pull`, `/api/sync/purge` alongside health & auth (8 routes total) |
| `EXPLAIN QUERY PLAN` (first page & continuation) | PASS | Both `sync_seq > ?1 AND sync_seq <= ?2` and `(sync_seq, id) > (?1, ?2) AND sync_seq <= ?3` confirm direct `idx_transactions_sync_seq_id` usage (zero `SCAN transactions`) |
| `npm run typecheck` | PASS | `cf-typegen` + `client`, `sw`, `worker`, and `node` tsconfigs all exit 0 |
| `npm run lint` | PASS | 0 errors, 0 warnings |
| `npm run format:check` | PASS | All matched files formatted with Prettier |
| `npm test` | PASS | **27/27 test files, 126/126 tests** (`unit`: 98/98, `worker` in `workerd`: 28/28) in `6.63s` |
| `npm run build` | PASS | Worker `350.49 kB` (`82.26 kB` gzip); client precache 14 entries (`544.78 KiB`); `sw.js` generated |
| `npx wrangler deploy --dry-run` | PASS | `342.28 KiB` / `79.89 kB` gzip upload; 15 asset files; zero `.dev.vars` |
| Worker bundle leak & secret scan | PASS | `WORKER_LEAK=False`; `FILES_SCANNED=141 SECRET_HITS=0` |

### 6. Known Caveats & Hooks for Phases 5, 8, 11, 12

- **Future-skewed push retry caveat:** A timestamp clamped from `> serverNow + 5 min` to `serverNow` clamps to a slightly newer `serverNow` on retry seconds later (accepted once per retry window). Normal timestamps (`<= +5 min`) remain strictly idempotent with zero `sync_seq` drift.
- **PITR `resetRequired` merge behavior:** Resetting `lastSyncedSeq = 0` after a D1 Time Travel rollback re-pulls server history via `put()` (preserving any local rows written after the rollback point rather than wiping Dexie). Phase 11's backup Full Replace covers deliberate destructive restores.
- **Zero-row extra pull on exact table boundary:** When `changes.length === limit` on the last row of a table `k < 13`, one cheap 0-row continuation read advances to table `k+1`.
- **Hooks Ready:**
  - **Phase 5 (Categories, Wallets, Transfers & Onboarding):** Gate Onboarding on `useSyncBootstrap()`; route all creates/edits/transfers+fees/reconciliations through `putSyncedRecord` / `putSyncedRecordsBatch` / `softDeleteSyncedRecord`.
  - **Phase 8 (Recurring Auto-Deduct):** Materialize occurrences & linked expenses per `(ruleId, cycleKey)` via `putSyncedRecordsBatch`; Phase 4 guarantees cross-device single-charge convergence.
  - **Phase 11 (Recycle Bin & Backup Full Replace):** Invoke `POST /api/sync/purge` + `purgeExpiredLocalTombstones(30)` explicitly from Recycle Bin maintenance; call `markAllSyncedRecordsDirty()` after atomic Full Replace import to push restored state to D1.
  - **Phase 12 (Google Drive Backup):** Keep `/api/drive/*` separate from `/api/sync/*`; Drive snapshots reuse `syncedSnapshotV1Schema` independently of the D1 outbox.

---

## Phase 5: Categories, Multi-Wallet System, Transfers & First-Time Onboarding

- **Status:** Completed (all CLI verification checks passing; manual browser/PWA verification pending user execution)
- **Completion Date:** 2026-12-30
- **TDD Approach:** Vertical Red → Green slices across 5 confirmed seams (`category-service`, `wallet-service`, `transfer-service`, `onboarding-service`, and `phase5-sync` in real `workerd` D1) using exact integer-paisa worked literals and `fake-indexeddb`, followed by static `web-design-guidelines` review across all new UI files (fixes applied inline before final CLI verification).

### 1. Summary of Everything Implemented

- **Module 1 — 2-Level Category & Sub-Category Manager (`More / Settings → Categories` via `?section=categories`):**
  - Full CRUD for unlimited Parent (`expense` / `income` / `savings_investment`) & Sub-Categories (max depth 2 enforced via `validateCategoryDepth`, role inherited strictly from parent).
  - Custom built-in single-stroke SVG icon or emoji + color token swatches (`IconColorPicker`).
  - Drag-to-reorder (text selection disabled + `inert` during drag) plus accessible Move Up / Move Down buttons at both parent and child levels.
  - `pinToHome` toggle and optional monthly cap (`monthlyCapPaisa` for expense sub-categories via safe calculator `AmountInput`).
  - Auto-creates `"General"` sub-category whenever a parent is created or when deleting/archiving the sole non-`"General"` child would otherwise leave an active parent empty; blocks archiving/deleting `"General"` when it is the last active child of an active parent.
  - **Referenced Role-Change Guard:** Blocks changing a parent category's `role` (and disables other role radios in `EditParentCategoryDrawer`) if the parent or any child is already referenced by `transactions`, `transactionSplits`, `recurringRules`, `quickTemplates`, or `categoryReallocations`.
  - **Safe Archival & Unarchive:** Referenced categories set `isArchived = true` (hidden from new-entry pickers while preserving historical labels in `computeCategoryCaps` / edit mode); unreferenced categories soft-delete (`deletedAt`); unarchiving restores parent if needed.
  - **Single-Month Category Budget Reallocation:** Scoped strictly to active `useMonth().state.monthKey`, enforcing positive paisa, distinct expense sub-categories, zero wallet impact, displaying live `Base Cap / In-Out / Effective / Spent` strictly from Phase 3 `computeCategoryCaps` (automatically reverts in `M+1`).
- **Module 2 — Multi-Wallet System & Wallets Tab (`/wallets`):**
  - Full CRUD for unlimited Bengali UTF-8 safe wallets (`মানিব্যাগ`, `বিকাশ`, etc.), drag + Move Up/Down reorder, `isDefault` single-default enforcement (atomic clearing on create/update + auto-promotion on archive/delete).
  - **Strict `isOnBudget ↔ containerType` Constraint:** Both `wallet-service` and `WalletDrawer` lock `containerType` to `'spending'` when `isOnBudget === true`, and constrain `containerType` to `'savings' | 'investment'` when `isOnBudget === false`.
  - **Quick Balance Reconciliation (`ReconcileWalletDrawer` / `reconcileWalletBalance`):** Derives `previousBalancePaisa` strictly as of `adjustmentDate` (defaulting to `todayLocalDate`, NEVER the Month Switcher's viewed month) and stamps the exact same date onto the resulting signed `balance_adjustment` transaction (excluded from Income, Expense, and Spending Limits; zero delta is a no-op).
  - **3 Summary Cards** derived strictly from Phase 3 `computeNetWorth`, rendered strictly through `<MoneyAmount />`: **On-Budget Total**, **Off-Budget Total** (`Liquid Savings` + `Investments` breakdown), and **Total Net Worth** with `Include Debts` toggle (`+ Receivables - Payables`).
  - Compact **Recent Transfers** panel (edit + delete with linked-fee cascade confirmation) and reserved dashed layout sections for **Tuition & Debts** (Phase 7) and **Savings Center & Sinking Funds** (Phase 9), plus quick link to Categories (`?section=categories`).
- **Module 3 — Money Flow & Transfer Engine (`TransferDrawerProvider` + `T` Shortcut):**
  - Explicit `CreateTransferDrawer` and `EditTransferDrawer` variants wired to Phase 2's **`T` shortcut** (suppressed while any overlay/wizard is active via `overlay-stack.ts`).
  - Blocks `sourceWalletId === targetWalletId` and non-positive amounts.
  - Pure `computeTransferImpactPreview` covering all 4 matrix directions (`On→On`, `On→Off Savings/Investment`, `Off Savings/Investment→On`, `Off→Off` incl. `Savings↔Investment` zero-drift internal reallocation) with live `<MoneyAmount />` deltas.
  - Optional inline **Transfer Fee** (defaults to Source wallet, editable to Target/any wallet, defaults to `Fees/Charges` expense sub-category) creating a linked `expense` transaction (`linkedParentTransactionId`) with atomic cascade edit (update, newly add, or soft-delete when cleared to `0`), cascade soft-delete (`ConfirmDialog` warning when fee attached), and atomic cascade restore helper.
- **Journey 1 — 4-Step First-Time Onboarding Wizard (`OnboardingGate` + `OnboardingWizard`):**
  - **Bootstrap Gate Contract:** `evaluateOnboardingGate` returns `'show_wizard'` **only** when `useSyncBootstrap().completed === true && !isBootstrapping && walletsLoaded === true && nonDeletedWalletCount === 0 && !dismissedInSession`. Returns `'waiting_for_bootstrap'` while initial cloud pull has not finished (never races Journey 6 fresh-device restore!).
  - Step 1: Editable starter wallets (`মানিব্যাগ`, `bKash`, `Savings Wallet`) defaulting `openingEffectiveDate` to `${currentMonthKey}-01` with live Month 1 Rollover / Total Wealth / Income (`৳0`) / Monthly Savings (`৳0`) preview.
  - Step 2: Customizable starter 2-level categories (preserving `"General"`, `Fees/Charges`, and `Tuition`).
  - Step 3: Optional `currentMonthKey` Max Spending Limit & Monthly Savings Target (`monthlyGoals`).
  - Step 4: Skippable optional starter Tuition Students (defaultWalletId strictly validated against Step 1 wallets) and Old/Existing Receivables (`old_existing_due`, `walletId: null`, `linkedTransactionId: null`).
  - Double-submit guarded via both React `busy` state, synchronous `submittingRef`, and DB check inside `completeOnboarding` rejecting if non-deleted wallets already exist.
- **Preferences Bridge & Reactive Hooks:** Added `PreferencesProvider` (reads synced `appPreferences` singleton via `useLiveQuery` with Phase 1 defaults fallback, syncs `appPreferences.theme` into `ThemeProvider` only once persisted, and connects live `formatOptions` to `<MoneyAmount />` without breaking standalone rendering).

### 2. Key Paths, Reusable Exports & Route Contracts

| Path | Key Exports / Role |
| :--- | :--- |
| `src/client/preferences/preferences-context.ts` & `PreferencesProvider.tsx` | `PreferencesContext`, `usePreferences`, live `formatOptions`, `timeZone`, `todayLocalDate`, theme sync |
| `src/client/hooks/useFinPulseData.ts` | `useWallets`, `useCategories`, `useTransactions`, `useCategoryReallocations`, `useMonthlyGoal`, `useAccountingSnapshot` (`{ data, isLoaded }`) |
| `src/client/components/overlay-stack.ts` | LIFO `pushOverlay` / `popOverlay` / `isTopOverlay` / `hasOpenOverlay` (`Esc` & `T` guard) |
| `src/client/components/DrawerFrame.tsx` & `ConfirmDialog.tsx` | Responsive bottom-sheet / side-drawer & accessible confirmation dialog |
| `src/client/components/amount-utils.ts` & `AmountInput.tsx` | Safe calculator Taka input (`evaluateExpressionToPaisa`, zero `eval`, live `<MoneyAmount />` preview) |
| `src/client/components/entity-icon-options.ts`, `EntityIcons.tsx`, `IconColorPicker.tsx` | Consistent single-stroke icon glyphs + emoji + semantic color swatches |
| `src/client/components/WalletPicker.tsx` | Reusable grouped Wallet Picker (Bengali UTF-8 safe, archived excluded unless `includeWalletIds`, Privacy Mask inside option text) |
| `src/client/components/SubCategoryPicker.tsx` | Reusable 2-level grouped Sub-Category Picker (archived excluded unless `includeCategoryIds`, `role` filter) |
| `src/client/features/categories/category-service.ts` | `listCategoryTree`, `getSelectableSubCategories`, `createParentCategory`, `createSubCategory`, `updateCategory`, `reorderCategories`, `archiveOrDeleteCategory`, `unarchiveCategory`, `createCategoryReallocation`, `updateCategoryReallocation`, `softDeleteCategoryReallocation` |
| `src/client/features/categories/CategoriesView.tsx`, `CategoryDrawer.tsx`, `CategoryReallocationDrawer.tsx` | Mounted at `/settings?section=categories` |
| `src/client/features/wallets/wallet-service.ts` | `validateBudgetContainerPair`, `getSelectableWallets`, `createWallet`, `updateWallet`, `reorderWallets`, `archiveOrDeleteWallet`, `unarchiveWallet`, `reconcileWalletBalance` |
| `src/client/features/wallets/WalletsView.tsx`, `WalletDrawer.tsx`, `ReconcileWalletDrawer.tsx` | Mounted at `/wallets` |
| `src/client/features/transfers/transfer-service.ts` | `computeTransferImpactPreview`, `findDefaultFeeSubCategory`, `getLinkedFeeTransactions`, `createTransferWithOptionalFee`, `updateTransferWithOptionalFee`, `softDeleteTransferWithFeeCascade`, `restoreTransferWithFeeCascade` |
| `src/client/features/transfers/transfer-context.ts`, `TransferDrawerProvider.tsx`, `TransferDrawer.tsx` | `useTransferDrawer()` (`openNewTransfer`, `openEditTransfer`, `closeTransfer`), wired to `T` shortcut |
| `src/client/features/onboarding/onboarding-service.ts`, `onboarding-context.ts`, `OnboardingGate.tsx`, `OnboardingWizard.tsx` | `evaluateOnboardingGate`, `buildStarterOnboardingDraft`, `completeOnboarding`, `useOnboarding()` |
| `tests/unit/category-service.test.ts`, `wallet-service.test.ts`, `transfer-service.test.ts`, `onboarding-service.test.ts`, `tests/worker/phase5-sync.test.ts` | 18 new Phase 5 tests (incl. real `workerd` D1 push/pull integration) |

### 3. CLI Verification Results

| Command / Check | Result | Notes |
| :--- | :--- | :--- |
| `npm run typecheck` | PASS | `cf-typegen` + `client`, `sw`, `worker`, and `node` tsconfigs all exit 0 |
| `npm run lint` | PASS | 0 errors, 0 warnings |
| `npm run format:check` | PASS | All matched files formatted with Prettier |
| `npm test` | PASS | **32/32 test files, 144/144 tests** (`unit`: 115/115, `worker` in `workerd`: 29/29) in `8.52s` |
| `npm run build` | PASS | Worker `350.49 kB` (`82.26 kB` gzip); client precache 14 entries (`726.95 KiB`); `sw.js` generated |
| Worker bundle leak, secret & `eval` scans | PASS | `WORKER_LEAK=False`; `FILES_SCANNED=175 SECRET_HITS=0`; `EVAL_HITS=False` |
| `web-design-guidelines` static review | PASS | Fixed `react-refresh` constant/helper splits, conditional drawer mount resets, `overlay-stack` wizard shortcut guard, Off-Budget `'spending'` fallback group, `autoComplete="off"` / `name` / `inputMode` on Step 4 inputs |

### 4. Known Caveats & Hooks Left for Phases 6, 7, 8 & 9

- **Bundle size notice:** `dist/client/assets/index-*.js` crossed Vite's 500 kB default warning (`689.43 kB` / `190.03 kB` gzip). Phase 10 should code-split Chart.js cleanly while keeping chunks precached for offline launch.
- **Unresolved `PreferencesContext` `nowMs`:** `PreferencesProvider` tracks `nowMs` in React state refreshed on `focus`/`visibilitychange` so render stays pure (`react-hooks/purity`).
- **Hooks Ready:**
  - **Phase 6 (Quick Logging, Splits & History Ledger):** Reuse `<WalletPicker />`, `<SubCategoryPicker />`, `<AmountInput />`, `<DrawerFrame />`, `<ConfirmDialog />`, `useTransferDrawer().openEditTransfer`, `softDeleteTransferWithFeeCascade`, and `restoreTransferWithFeeCascade` (for 5-second Undo Toast restoring transfer + linked fee atomically).
  - **Phase 7 (Income, Tuition & Debts):** Replace the reserved **Tuition & Debts** card in `WalletsView.tsx`; starter `tuitionStudents`, `contacts`, and `debtEntries` (`old_existing_due`) created during Onboarding already feed Phase 3's `NetWorthSummary` toggle (`+ Receivables - Payables`).
  - **Phase 8 (Recurring Bills, Goals & Review Ritual):** Reuse `useMonthlyGoal(monthKey)` and Onboarding's optional `monthlyGoals` seed without overwriting user targets; reuse `useTransferDrawer()` for Review Ritual's "Sweep Leftover to Savings".
  - **Phase 9 (Home Dashboard Bento & Savings Center):** Mount Home Hero **`⇄ Transfer`** button straight to `useTransferDrawer().openNewTransfer()`; replace the reserved **Savings Center & Sinking Funds** card in `WalletsView.tsx`; read `pinToHome` sub-categories from `useCategories()` for the Quick-Add Grid.

---

## Phase 6: Quick Daily Expense Logging, Templates, Split Transactions & Transaction Ledger

- **Status:** Completed (all CLI verification checks passing; manual browser/PWA/Excel verification pending user execution)
- **Completion Date:** 2026-12-30
- **TDD & Review Workflow:** Vertical Red → Green slices across 6 seams (`transaction-service`, `template-service`, `history-filter`, `csv-export`, `history-perf` 2,000-tx benchmark, and `phase6-sync` in real `workerd` D1) using exact integer-paisa worked literals and `fake-indexeddb`, followed by a static `web-design-guidelines` review pass (caught & fixed nested `<button>` inside `<button>` in `TransactionRow`, Enter-key form-submit trap in `PresetChipsBar`, split-receipt delete `aria-label` clarity in `PinnedSubCategoryTiles`, inline Min/Max filter validation errors in `HistoryView`, and `frac === 0n` BigInt check in `csv-export`).

### 1. Summary of Everything Implemented

- **Module 4 & Journey 2 — Quick Daily Expense Logging, Presets, Tiles & Templates:**
  - **Quick-Add Drawer (`CreateExpenseDrawer` & `EditTransactionDrawer`):** Wired globally to desktop **`N` shortcut** (guarded by `overlay-stack.ts`). General `Expense` defaults to the active default **On-Budget** wallet (`WalletPicker filter="on_budget"`; existing Off-Budget charges/linked fees remain editable via `includeWalletIds`). Defaults necessity to `Essential` with 1-tap toggle to `Want`. Uses Phase 1's safe `evaluateExpressionToPaisa` parser (`AmountInput`, live `= <MoneyAmount />` preview, zero `eval`/`new Function`). Date picker defaults to `todayLocalDate` and supports backdating (recomputing Phase 3 rollovers automatically).
  - **Configurable Preset Chips:** Reads `appPreferences.presetAmountsPaisa` (default `[2000, 3000, 5000, 10000]` = `+৳20`, `+৳30`, `+৳50`, `+৳100`), accumulates cleanly in integer paisa on empty, `0`, plain numbers, valid expressions (e.g. `20+35` + `+৳15` → `70`), or malformed text via `accumulatePresetAmountInput`, and includes an inline `"Edit chips"` editor persisting straight to `appPreferences` singleton (1–12 unique positive paisa chips).
  - **Pinned Daily Sub-Category Tiles & Today's Mini-Log (`PinnedSubCategoryTiles`):** Displays active `pinToHome === true` expense sub-categories with `Today: <MoneyAmount />` (split receipts contribute strictly their matching child split line — zero double-counting) and a `44×44px` `+` button pre-selecting that sub-category. Tapping Today's Total expands **Today's Mini-Log** with 1-tap Edit and 1-tap Delete (with 5-second Undo Toast). Mounted inside a minimal Phase 6 **Quick Daily Logging** card on the **Home** route (zero Phase 9 bento).
  - **1-Tap Quick Templates (`QuickTemplatesStrip` & `TemplatesManagerDrawer`):** Full CRUD + accessible Move Up / Move Down reorder; tapping any template fires `fireQuickTemplate` immediately (`< 50ms` local write, zero form open) and pops a 5-second Undo Toast (`Logged “<title>” · Undo`). Expense templates enforce On-Budget wallets; income templates accept any wallet.
  - **Atomic Split Transactions (`SplitEditor`):** Toggles inside the expense/income drawer, enforcing `>= 2` lines and exact integer-paisa `Remaining: ৳0` before save (`validateSplitGroup`), with per-line `<SubCategoryPicker />`, `<AmountInput />`, `Essential`/`Want` toggle, `<TagInput />`, and note. Removing down to 1 line or clicking `"Collapse to single"` cleanly converts back to a non-split transaction and atomically soft-deletes old child `transactionSplits`.
  - **Reusable `#tags` Chip Input (`TagInput`):** Lowercase normalization via `normalizeTags`, comma/Enter commit, Backspace pop, and offline `<datalist>` autocomplete across existing transaction, split, and template tags.
- **Module 14 — History Tab, Search, Multi-Facet Filters, 5s Undo & Filtered CSV Export:**
  - **Global `/` Shortcut & Search Trigger:** Pressing `/` (or clicking top-bar Search) navigates straight to `/history` and focuses the live offline search input (replacing Phase 2's placeholder dialog).
  - **Date-Grouped Chronological Timeline (`HistoryView` & `TransactionRow`):** Descending date headers (`Today · …`, `Yesterday · …`, formatted via `Intl.DateTimeFormat`) showing daily `Spent` and `Income` (Privacy Mask everywhere, no sign leak when masked). Uses `useDeferredValue` + `useMemo`, pre-indexed `Map` lookups, single-pass filter/group/summary iteration, and CSS `content-visibility: auto` (`.fp-ledger-item`, `.fp-date-group`).
  - **Split-Aware Combinable Multi-Facet Filters (URL-Synced):** Defaults to `'month'` (bound to `useMonth().state.monthKey` so stepping the top-bar Month Switcher updates the ledger naturally). Offers `Month`, `Today`, `Week`, `Last Month`, `All`, `Custom` dates, Transaction Kind chips, Parent/Sub-Category, Budget Scope (`On-Budget` / `Off-Budget`), specific Wallet, Necessity (`Essential` / `Want`), `#tags` chips (AND), and Min–Max Amount. Parent/Sub-Category, Necessity, and `#tags` inspect child `transactionSplits` so matching split receipts are never silently dropped.
  - **Cashflow-Pure Live Summary Bar:** Displays `Receipts` (split counted **once**), `Total Outflow` (`expense` only), `Total Inflow` (`income` only), and `Avg Expense`/`Average` (`dividePaisaHalfUp`), excluding `transfer`, `balance_adjustment`, and `debt_movement` with an explicit footnote (`Transfers` / `Adjustments/Debt`) whenever non-zero.
  - **Global 5-Second Undo Toast (`UndoToastProvider`):** Clears any previous timeout whenever a second undoable action arrives (never prematurely dismisses the newest toast); cancels cleanly on unmount; honors `prefers-reduced-motion`. Atomically restores normal rows, split receipts (header + exact deleted split children), and **transfer + linked fee pairs** (wired across History, Mini-Log, EditTransactionDrawer, EditTransferDrawer, and WalletsView). Rows not undone after 5s remain soft-deleted (`deletedAt !== null`) for Phase 11's 30-day Trash.
  - **Filtered CSV Export (`csv-export.ts` pure + `csv-download.ts` DOM):** Always exports real **unmasked** numeric amounts even when Privacy Mask is ON. Prepends UTF-8 BOM (`\uFEFF`) with `\r\n` CRLF endings for Windows Excel Bengali rendering (`মানিব্যাগ`, `বিকাশ`). Neutralizes leading `=`, `+`, `-`, `@`, `\t`, `\r` (including leading-whitespace bypasses like `"  =SUM(1)"`) on **text columns only** while leaving negative numeric columns (`-70`, `-18.50`) untouched.

### 2. Key Files & Exported Reusable Components

| Path | Key Exports / Role |
| :--- | :--- |
| `src/client/features/transactions/transaction-hooks.ts` | `TransactionLifecycleHooks`, `TransactionLinkCallbacks`, `UndoDeletePayload`, `registerTransactionLifecycleHooks`, `TransactionLinksContext`, `useTransactionLinkCallbacks` |
| `src/client/features/transactions/transaction-service.ts` | `resolveDefaultExpenseWallet`, `validateExpenseWallet`, `accumulatePresetAmountInput`, `computeSplitRemainingPaisa`, `createExpenseTransaction`, `updateTransaction`, `softDeleteTransactionWithLinks`, `restoreDeletedTransaction`, `updatePresetAmounts`, `getTodayEntriesForSubCategory` |
| `src/client/features/transactions/template-service.ts` | `createQuickTemplate`, `updateQuickTemplate`, `reorderQuickTemplates`, `softDeleteQuickTemplate`, `fireQuickTemplate` |
| `src/client/features/transactions/undo-toast-context.ts` & `UndoToastProvider.tsx` | `UNDO_TOAST_DURATION_MS`, `useUndoToast()`, `<UndoToastProvider />` |
| `src/client/features/transactions/quick-add-context.ts`, `QuickAddProvider.tsx`, `QuickAddDrawer.tsx` | `useQuickAdd()` (`openNewExpense`, `openEditTransaction`, `closeQuickAdd`), `<CreateExpenseDrawer />`, `<EditTransactionDrawer />` |
| `src/client/features/transactions/TagInput.tsx` & `SplitEditor.tsx` | `<TagInput />`, `<SplitEditor />` |
| `src/client/features/transactions/PinnedSubCategoryTiles.tsx` | `<PinnedSubCategoryTiles />` (with expandable Today's Mini-Log) |
| `src/client/features/transactions/QuickTemplatesStrip.tsx` & `TemplatesManagerDrawer.tsx` | `<QuickTemplatesStrip />`, `<TemplatesManagerDrawer />` |
| `src/client/features/transactions/TransactionRow.tsx` | `<TransactionRow />` (reusable across History & Phase 7/10 drill-downs) |
| `src/client/features/history/history-filter.ts` | `buildHistorySearchIndex`, `filterAndGroupTransactions`, `resolveDateRangeBounds`, `createDefaultHistoryFilters`, `countActiveHistoryFilters`, `parseHistoryFiltersFromSearch`, `serializeHistoryFiltersToSearch` |
| `src/client/features/history/csv-export.ts` & `csv-download.ts` | Pure DOM-free `neutralizeCsvTextCell`, `formatCsvNumericAmount`, `buildTransactionsCsv`; browser-only `downloadCsvFile` |
| `src/client/features/history/HistoryView.tsx` | Complete History Tab mounted at `/history` |
| `src/client/hooks/useFinPulseData.ts` | Added `useTransactionSplits()`, `useQuickTemplates()` |
| `tests/unit/transaction-service.test.ts`, `template-service.test.ts`, `history-filter.test.ts`, `csv-export.test.ts`, `history-perf.test.ts`, `tests/worker/phase6-sync.test.ts` | 19 new Phase 6 tests (incl. 2,000-tx perf benchmark & real `workerd` D1 sync) |

### 3. 2,000-Transaction Performance Benchmark Timing

Executed headless via `tests/unit/history-perf.test.ts` (`performance.now()`, 2,000 synthetic transactions incl. split receipts, Bengali wallet names, `#tags`, contacts, and students; combined query `'মানিব্যাগ'` + `necessity: 'want'` + `tags: ['cox-bazar']` across `'all'` dates; 133 matched):

| Run Context | Index Build | Max Filter + Search + Group + Summary | Budget | Status |
| :--- | :--- | :--- | :--- | :--- |
| Isolated run | `9.19 ms` | `0.50 ms` | `< 50 ms` | PASS |
| Full suite run (38 parallel files) | `9.96 ms` | `7.86 ms` | `< 50 ms` | PASS |

### 4. CLI Verification Results

| Command / Check | Result | Notes |
| :--- | :--- | :--- |
| `npm run typecheck` | PASS | `cf-typegen` + `client`, `sw`, `worker`, and `node` tsconfigs all exit 0 |
| `npm run lint` | PASS | 0 errors, 0 warnings |
| `npm run format:check` | PASS | All matched files formatted with Prettier |
| `npm test` | PASS | **38/38 test files, 163/163 tests** (`unit`: 133/133, `worker` in `workerd`: 30/30) in `8.46s` |
| `npm run build` | PASS | Worker `350.49 kB` (`82.26 kB` gzip); client precache 14 entries (`830.63 KiB`); `sw.js` generated |
| Static scans | PASS | `WORKER_LEAK=False`; `src/` `eval`/`new Function` matches = `0` (only 2 negative literals in `tests/unit/calculator.test.ts`); `FILES_SCANNED=199 SECRET_HITS=0` |
| `web-design-guidelines` static review | PASS | Fixed nested buttons in `TransactionRow`, Enter-key trap in `PresetChipsBar`, split-delete `aria-label` clarity, inline Min/Max filter validation, pure `csv-export`/`csv-download` split |

### 5. Lifecycle Hooks & Caveats Ready for Phases 7, 8, 9, 10 & 11

- **Lifecycle Hooks (Phases 7 & 8):** Register listeners via `registerTransactionLifecycleHooks({ onAfterSave, onBeforeDelete, onAfterDelete, onAfterRestore })` (zero History row rewrite needed for Tuition status or Recurring occurrence links). Pass `onInspectLinkedTuition`, `onInspectLinkedDebt`, and `onInspectLinkedRecurring` via `<TransactionLinksContext value={...}>` so linked chips become clickable jump buttons automatically.
- **Reusable Home & Analytics Mounts (Phases 9 & 10):** Phase 9 replaces `HomeQuickLogView` with the full bento while mounting `<PinnedSubCategoryTiles />`, `<QuickTemplatesStrip />`, and `useQuickAdd().openNewExpense` directly. Phase 10 can mount `<TransactionRow />` for chart drill-downs and code-split Chart.js (`dist/client/assets/index-*.js` is now `791.49 kB` / `211.57 kB` gzip).
- **Templates Reorder Caveat:** `TemplatesManagerDrawer` provides accessible Move Up / Move Down buttons (no drag gesture required in Phase 6).
- **Editing Linked Fees:** Tapping/editing a linked transfer fee in History intentionally routes to `EditTransferDrawer(tx.linkedParentTransactionId)` so fee and parent transfer stay synchronized.
- **Recycle Bin (Phase 11):** Soft-deleted rows not undone within the 5-second Undo Toast retain `deletedAt !== null` and remain recoverable for 30 days.
- **Pure `csv-export.ts` Split:** Keep DOM Blob download logic strictly in `csv-download.ts` so `csv-export.ts` stays importable under DOM-free Node tests.


---

## Phase 7: Income, Student-Wise Tuition Tracker & Receivables/Payables Ledger

- **Status:** Completed (all CLI verification checks passing; manual browser/PWA verification pending user execution)
- **Completion Date:** 2026-12-30
- **TDD Approach:** Vertical Red → Green slices across 4 confirmed seams (`income-tuition-service`, `debt-service`, History search integration, and `phase7-sync` in real `workerd` D1) using exact integer-paisa worked literals and `fake-indexeddb`, followed by a static `web-design-guidelines` review across all new/modified UI files (fixed `AmountInput` inline alert placement, curly quotes in `DebtDrawers.tsx`, error clear on `"Pay Full"`, `month` input placeholder fallback, and inline error state on the PRD L157 Settings checkbox).

### 1. Summary of Everything Implemented

- **Module 10 & Journey 3 — General Income Logging & Student-Wise Tuition Tracker:**
  - **Income Drawer (`CreateIncomeDrawer` & `IncomeDrawerProvider`):** Wired globally to desktop **`I` shortcut** (guarded by `overlay-stack.ts`; removed Phase 2 placeholder notice) and exported via `useIncomeDrawer().actions.openNewIncome(preset?)` for Phase 9's Home `+ Add Money` button. Supports **any active wallet** (`WalletPicker filter="all"`), atomic split income, `#tags`, backdating, and notes. Reuses `QuickAddFormBody` with a new `renderWalletHelper` slot displaying `<OffBudgetIncomeNotice />` inline whenever an Off-Budget Savings/Investment wallet is chosen (in both Create and Edit drawers).
  - **Tuition Student Profiles (`CreateTuitionStudentDrawer`, `EditTuitionStudentDrawer`, `tuition-service.ts`):** CRUD for student name (Bengali UTF-8 safe), monthly fee (integer paisa), expected salary day (1–31, clamped cleanly on shorter months incl. Feb 28/29), optional default receiving wallet, and safe Archive setting `archivedFromMonth` (preserving historical Tuition Boards strictly earlier than `archivedFromMonth`, plus collapsible **Archived Students** restore). Unreferenced students can be soft-deleted; referenced students block deletion and guide users to Archive.
  - **Monthly Tuition Board (`TuitionBoardView`):** Mounted under **Wallets → Tuition** (`?tab=tuition`), bound strictly to active `MonthSwitcher`. Expected vs. Received summary bar (`Expected`, `Received`, `Pending`, counts, semantic progress bar) derived strictly from Phase 3 `computeTuitionBoard`. 1-tap **Mark Paid** / **Add Payment** opens `MarkTuitionPaidDrawer` pre-filling remaining balance when `PARTIAL`, falling back cleanly to `resolveDefaultIncomeWallet(wallets)` if `defaultWalletId` was archived or deleted, defaulting sub-category to `Tuition`, and accepting any active wallet. Editing/deleting/restoring a linked `income` row in History preserves `tuitionStudentId` and dynamically recomputes `PAID` / `PARTIAL` / `UNPAID`.
- **Module 11 & Journey 5 — Receivables, Payables & Settled Archive Ledger:**
  - **Sub-Views under Wallets Tab (`?tab=overview|tuition|receivables|payables|settled`):** Keeps Mobile bottom navigation strictly at 5 tabs while exposing **Receivables (“Owed to Me”)**, **Payables (“I Owe”)**, **Settled Archive**, and **Tuition**. Replaces Phase 5's dashed `Tuition & Debts` reservation with a live summary card + quick jump buttons (leaving the Phase 9 `Savings Center & Sinking Funds` reservation untouched).
  - **All-Time Live Contact Balances (Zero Duplicated Math):** `debt-invariants.ts` delegates strictly to Phase 3 `computeNetWorth(snapshot, { kind: 'date', localDate: '9999-12-31' })` for Receivables/Payables/Settled views and over-repayment guards, while `WalletsView`'s **Total Net Worth** summary card stays anchored to the selected month-end snapshot (`Include Debts` toggle shows live `+ Receivables - Payables`).
  - **Explicit Modes & Wallet Scope Rules:** `CreateContactWithDebtDrawer` & `AddDebtMovementDrawer` offer `new_with_wallet` (restricted to On-Budget wallets via `filter="on_budget"` with helper note so `otherOffBudgetDebtDeltaPaisa === 0`) vs. `old_existing_due` (`walletId: null, linkedTransactionId: null`, zero wallet impact). `RepayDebtDrawer` accepts **all active wallets** (`filter="all"`), including direct Off-Budget Savings/Investment deposits/withdrawals, with `"Pay Full"` quick fill and dynamic impact preview reflecting the live **PRD L157** toggle.
  - **PRD L157 Toggle & Snapshot Wiring:** Added **Accounting Rules** card in `More / Settings` persisting `includeDirectRepaymentsInMonthlySavings` (default `false`) to `appPreferences` singleton via shared `upsertAppPreferences`. Updated `useAccountingSnapshot()` (`useFinPulseData.ts`) to fetch and attach `preferences` so toggling PRD L157 immediately updates live cashflow & savings calculations everywhere. Debt repayments store `countsTowardMonthlySavings: null` so the global toggle applies dynamically.
  - **Over-Repayment, Negative-Balance & Cascade Guards:** `assertDebtInvariant` blocks over-repayment on create, edit (`replace`), unsafe loan deletion (`remove`), and Undo Toast race-window restores (`restore`) — never allowing silent negative balances. `EditDebtEntryDrawer` handles `old_existing_due` cleanly without a wallet picker or linked-tx assumption and constrains `new_with_wallet` to On-Budget wallets. `softDeleteDebtEntryWithCascade` / `softDeleteTransactionWithLinks` (when deleting `debt_movement` from History) atomically soft-delete **both** `debtEntries` and linked `debt_movement` `transactions`; `restoreDeletedDebtEntry` / `restoreDeletedTransaction` re-validate debt invariants and restore **both** atomically.
  - **Settled Archive & Resume:** Contacts reaching `৳0` automatically move to **Settled** (`?tab=settled`); adding a new lending/borrowing entry resumes them back into active Receivables or Payables immediately.
  - **History Search & Cross-Links:** Verified Bengali/English contact names, student names, and debt notes are searchable in Phase 6 History. Wired `<TransactionLinksContext>` in `App.tsx` so clicking `Tuition: <Name>` or `Contact: <Name>` chips (or `"Open Contact Ledger"` inside `EditTransactionDrawer` for `debt_movement` rows) deep-links straight into `/wallets?tab=tuition&student=<id>` or `/wallets?tab=receivables|payables|settled&contact=<id>&debt=<id>`.

### 2. Key Files & Exported Hooks / Contracts

| Path | Key Exports / Role |
| :--- | :--- |
| `src/client/features/income/income-service.ts` | `resolveDefaultIncomeWallet`, `findDefaultTuitionSubCategory`, `createIncomeTransaction`, `updateIncludeDirectRepaymentsInMonthlySavings` |
| `src/client/features/income/income-context.ts`, `IncomeDrawerProvider.tsx`, `IncomeDrawer.tsx`, `OffBudgetIncomeNotice.tsx` | `useIncomeDrawer()` (`openNewIncome`, `openMarkTuitionPaid`, `closeIncomeDrawer`), `<CreateIncomeDrawer />`, `<MarkTuitionPaidDrawer />`, `<OffBudgetIncomeNotice />` |
| `src/client/features/tuition/tuition-service.ts` | `resolveMarkTuitionPaidDefaults`, `computePendingTuitionItems`, `createTuitionStudent`, `updateTuitionStudent`, `archiveTuitionStudent`, `unarchiveTuitionStudent`, `softDeleteTuitionStudentIfUnreferenced` |
| `src/client/features/tuition/usePendingTuition.ts` | `usePendingTuition(monthKeyOverride?)` (ready for Phases 8 & 9) |
| `src/client/features/tuition/TuitionBoardView.tsx` & `TuitionStudentDrawer.tsx` | Monthly Tuition Board & explicit Create/Edit Student drawers |
| `src/client/features/debts/debt-invariants.ts` | `ALL_TIME_AS_OF_DATE`, `computeLiveContactBalances`, `getLiveContactBalance`, `computeDebtMovementAmountPaisa`, `assertDebtInvariant` |
| `src/client/features/debts/debt-service.ts` | `partitionContactsByStatus`, `createContactWithInitialDebt`, `updateContact`, `addDebtEntry`, `updateDebtEntryWithCascade`, `softDeleteDebtEntryWithCascade`, `restoreDeletedDebtEntry` |
| `src/client/features/debts/DebtLedgerView.tsx`, `DebtDrawers.tsx`, `ContactDetailDrawer.tsx` | Receivables / Payables / Settled sub-views, explicit Create/Add/Repay/Edit drawers, chronological Contact detail drawer |
| `src/client/features/transactions/transaction-service.ts` | Exported `upsertAppPreferences`; added `debt_movement` ↔ `debtEntries` cascade in `softDeleteTransactionWithLinks` & invariant-guarded `restoreDeletedTransaction` |
| `src/client/hooks/useFinPulseData.ts` | Added `appPreferences` to `useAccountingSnapshot()`; added `useTuitionStudents()`, `useContacts()`, `useDebtEntries()` |
| `src/client/features/wallets/WalletsView.tsx`, `routes/StubViews.tsx`, `shell/AppShell.tsx`, `App.tsx` | URL-synced Wallets sub-tabs, live summary card, PRD L157 Accounting Rules toggle, `I` shortcut wiring, `<TransactionLinksContext>` deep-links |
| `tests/unit/income-tuition-service.test.ts`, `tests/unit/debt-service.test.ts`, `tests/worker/phase7-sync.test.ts` | 10 new Phase 7 tests (incl. Journeys 3 & 5, L157 OFF/ON, Undo restore race guard, Bengali search, real `workerd` D1 push/pull) |

### 3. CLI Verification Results

| Command / Check | Result | Notes |
| :--- | :--- | :--- |
| `npm run typecheck` | PASS | `cf-typegen` + `client`, `sw`, `worker`, and `node` tsconfigs all exit 0 |
| `npm run lint` | PASS | 0 errors, 0 warnings |
| `npm run format:check` | PASS | All matched files formatted with Prettier |
| `npm test` | PASS | **41/41 test files, 173/173 tests** (`unit`: 142/142, `worker` in `workerd`: 31/31) in `15.30s` |
| `npm run build` | PASS | Worker `350.49 kB` (`82.26 kB` gzip); client precache 14 entries (`920.47 KiB`); `index-*.js` `882.34 kB` (`228.55 kB` gzip); `sw.js` generated |
| Static scans | PASS | `WORKER_LEAK=False`; `SRC_EVAL_HITS=0`; `FILES_SCANNED=216 SECRET_HITS=0` |
| `web-design-guidelines` static review | PASS | Fixed `AmountInput` inline alert placement, curly quotes, `"Pay Full"` error clear, `month` input placeholder, and PRD L157 checkbox error handling |

### 4. Known Caveats & Hooks Ready for Phases 8 & 9

- **Bundle size note:** Client main bundle is `882.34 kB` (`228.55 kB` gzip); Phase 10 should code-split Chart.js cleanly while keeping precached offline launch.
- **No schema migrations required:** Phase 7 uses Phase 1 tables verbatim (`tuition_students`, `contacts`, `debt_entries`, `transactions.tuition_student_id`, `transactions.source_debt_entry_id`, `app_preferences.include_direct_repayments_in_monthly_savings`).
- **Hooks Ready:**
  - **Phase 8 (Review Ritual & In-App Smart Reminders):** Call `usePendingTuition(monthKeyOverride)` (or pure `computePendingTuitionItems(snapshot, monthKey, todayLocalDate)`) to list prior-month unpaid tuitions in the Month-Start Review Ritual and upcoming/overdue tuitions in offline In-App Reminders, and call `useIncomeDrawer().actions.openMarkTuitionPaid(studentId, monthKey)` inline.
  - **Phase 9 (Home Dashboard Bento & Savings Center):** Wire Home Hero **`+ Add Money`** directly to `useIncomeDrawer().actions.openNewIncome()`, Home Upcoming Strip to `usePendingTuition()` + `openMarkTuitionPaid(...)`, and replace the reserved `Savings Center & Sinking Funds` card in `WalletsView.tsx` (`overview` tab).


---

## Phase 8: Recurring Bills, Monthly Goals, Overspend Neutralization, Review Ritual & In-App Reminders

- **Status:** Completed (all CLI verification checks passing; manual browser/PWA verification pending user execution)
- **Completion Date:** 2026-12-30
- **TDD & Review Workflow:** Vertical Red → Green slices across 5 confirmed seams (`recurring-service`, `goals-service`, `review-service`, `reminder-engine` + `reminder-storage` with Vitest `toFake: ['Date']` timers, and `tests/worker/phase8-sync.test.ts` on real `workerd` D1), followed by parallel two-axis `code-review` (**Standards** incl. `web-design-guidelines` + Fowler 12-smell baseline, and **Spec** against Modules 7/8/12/15, Journey 4 & all 9 approved edge-case locks) pinned to `29c7e3c`. All High/Medium/Low actionable findings were fixed and covered by regression tests before final CLI verification.

### 1. Summary of Everything Implemented

- **Module 12 — Recurring & Fixed Expenses Manager + Safe Materializer (`More / Settings → Recurring` via `?section=recurring&rule=<id>`):**
  - Full CRUD for `Weekly` / `Monthly` / `Quarterly` / `Yearly` bill rules with due-day `1–31` clamping (`Feb 28/29`), On-Budget default wallet, expense sub-category, `reserve_manual` (default) vs `auto_deduct`, Pause/Resume rule, single-cycle **Skip / Restore**, and Delete rule (soft-delete preserving past transactions).
  - Single-flight deterministic `materializeRecurringOccurrences` starting at `max(anchorMonth, utcToLocalMonthKey(rule.createdAt, timeZone))` (no phantom historical backfills, while backfilling earlier due dates inside the current month). Preloads occurrences and transactions once per pass (zero N+1 queries).
  - **Dual-Device Offline `auto_deduct` Safety:** Future `auto_deduct` dates (`scheduledDate > todayLocalDate`) are **not** pre-inserted as `pending` occurrences (Phase 3's `computeSafeToSpend` reserves them virtually from Day 1). Only due/past-due `auto_deduct` cycles materialize atomically as `paid` + linked `expense` dated strictly on `scheduledDate` (`dueDate`, never `today`). Cross-device dual `auto_deduct` converges via D1 `unique_conflict` to **1 transaction & 1 occurrence**; cross-device **`Skip` vs. `Auto-Deduct`** race safeguard in `src/client/sync/coordinator.ts` soft-deletes any orphaned `txB` and queues a trailing push so D1 and both devices converge cleanly to `skipped`.
  - **Lifecycle Hooks & Promotion:** `registerRecurringLifecycleHooks` keeps `recurringOccurrences` synchronized across History edits, deletes, and Undo Toast restores (`auto_deduct` delete → `skipped` with in-place tombstone revival on re-pay; `reserve_manual` delete → `pending`). Switching `reserve_manual → auto_deduct` or unskipping a past-due `auto_deduct` cycle promotes the `pending` occurrence cleanly to `paid` + `tx`. Auto-deduct Undo Toast calls `undoAutoDeductOccurrences` directly in one atomic batch (zero `onAfterDelete` double-write).
  - Added clickable **“View Rule”** banner inside `EditTransactionDrawer` for recurring-linked expenses (`TransactionLinksContext.onInspectLinkedRecurring`).
  - `MarkBillPaidDrawer` allows variable amount edits and defaults payment date to `todayLocalDate` so settling an overdue manual bill does not silently backdate into a closed prior month.
- **Module 7 & Journey 4 — Monthly Goals, Tiered Alerts, Neutralization & Dual Streaks (`More / Settings → Goals` via `?section=goals`):**
  - Preserves Phase 5 Onboarding goal values cleanly on partial updates (`upsertMonthlyGoal`). Clearing `baseSpendingLimitPaisa` to `null` resets `neutralizationMode: 'none'` and `manualPartialNeutralizePaisa: null`.
  - Tiered alert bar (`<80%` Emerald On Track, `80–100%` Amber Early Warning + `Safe Daily Spend`, `>100%` Rose Red Alert with exact `rawOverspendPaisa`), Savings Target progress bar derived via exact `BigInt` `percentRatio` (zero floating-point math in React), and dual closed-month **Budget Streak** badges (skipping unset months).
  - Interactive reversible **Overspend Neutralization** drawer (`Full`, `Partial` `0..deficit`, `Fresh Start`) with native semantic radio inputs, live `<MoneyAmount />` effective-limit previews, `absorbedOverflowPaisa` no-double-spill notice, `submittingRef` + `Applying…` footer guard, and dynamic backdated recomputation.
  - **Privacy-Mask-Pure Badges:** `OverspendStatusBadge` renders strictly through `<MoneyAmount />` (never baked `formatBdt` strings); `formatNeutralizationBadgeText` requires an explicit mask-aware formatter callback.
- **Module 8 — Guided 3-Step Month-End / Month-Start Review Ritual:**
  - Dismissible `ReviewRitualCard` (auto-hidden in the user’s very first Onboarding month via `earliestMonthKey < currentMonthKey`, and hidden when viewing past months or already completed/dismissed in `appPreferences.dismissedReviewMonths`), plus manual **“Open Review Ritual”** triggers in Goals and Settings General.
  - 3-step `ReviewRitualWizard`: (1) Rollover per On-Budget wallet (including archived wallets with non-zero balances so rows sum to `totalRolloverPaisa`) + 1-tap **“Sweep Leftover to Savings”** reusing Phase 5 `createTransferWithOptionalFee` **defaulted to `todayLocalDate`** (keeping closed prior month untouched), (2) Embedded Neutralization choices (with **“Open Monthly Goals”** link when new month has no limit set), (3) Unpaid prior-month fixed bills & pending prior-month tuitions with inline **Mark Paid** / **Skip**.
- **Option C — Offline In-App Smart Reminder Banner Engine (`More / Settings → Reminders` via `?section=reminders`):**
  - Pure offline evaluator (`reminder-engine.ts`, zero `Notification` API, zero push infra, zero Durable Objects, zero Cron Triggers) wired to a minute-boundary clock tick in `PreferencesProvider` (`nowMs`, `localTimeHHMM`).
  - Triggers: (1) Daily check-in after configured local time (default `22:00`) strictly when **0 active `kind === 'expense'` transactions** exist today (ignores transfers, income, balance adjustments, debt movements, and soft-deleted rows), (2) Upcoming (default `3` lead days) & overdue fixed bills (including virtual future `auto_deduct` bills), (3) Expected & overdue student tuitions for the active month, (4) Pluggable **weekly backup reminder hook**.
  - Structured `amountPaisa` + `bill.title` / `bill.estimatedAmountPaisa` fields keep banner copy free of raw `৳` strings (`<MoneyAmount />` masking works cleanly). Device-local per-day dismissals stored under `LOCAL_STATE_KEYS.reminderDismissals` and auto-pruned on `Asia/Dhaka` midnight rollover.
  - `RemindersSettingsView` uses local draft state + **“Save Schedule”** validation so backspacing lead days never persists `0` to Dexie.

### 2. Exported Dashboard-Ready Components (for Phase 9) & Hooks (for Phases 11–12)

| Export | Source Path | Phase Consumer |
| :--- | :--- | :--- |
| `<GoalAlertCard onManageGoals? />` & `<OverspendStatusBadge badge />` | `src/client/features/goals/GoalAlertCard.tsx` | Phase 9 Home Bento |
| `<UpcomingBillsTuitionStrip onManageRecurring? onOpenTuition? />` | `src/client/features/recurring/UpcomingBillsTuitionStrip.tsx` | Phase 9 Home Bento |
| `<ReminderBannerContainer maxVisible? onOpenBackupSettings? />` | `src/client/features/reminders/ReminderBannerContainer.tsx` | Phase 9 Home Bento |
| `<ReviewRitualCard />` & `useReviewRitual()` | `src/client/features/review/ReviewRitualCard.tsx`, `review-context.ts` | Phase 9 Home Bento |
| `useReminderEngine().actions.setBackupReminderSource(status)` | `src/client/features/reminders/reminder-context.ts` | **Phases 11–12** Weekly Local / Google Drive Backup Reminder Hook (`{ lastBackupAt, daysThreshold?, actionLabel?, onAction? }`) |

*(All 4 Dashboard-ready components are temporarily mounted inside `HomeQuickLogView` in `src/client/routes/StubViews.tsx` until Phase 9 replaces it with the full bento grid.)*

### 3. Shared Helpers & Schema Status

- Added `diffDaysLocal` in `src/shared/calendar.ts` (reused in `recurring-service.ts` and `tuition-service.ts`).
- Added `LOCAL_STATE_KEYS.reminderDismissals` in `src/client/storage/local-state.ts`.
- Added `useMonthlyGoals()`, `useRecurringRules()`, `useRecurringOccurrences()` in `src/client/hooks/useFinPulseData.ts`.
- Added `loadAccountingSnapshotFromDb(db)` in `src/client/features/goals/goals-service.ts`.
- Added `buildMonthScheduleItems` pure selector in `src/client/features/recurring/recurring-service.ts`.
- Added single-stroke SVG icons (`BellIcon`, `RepeatIcon`, `TargetIcon`, `FlameIcon`, `AlertTriangleIcon`, `SkipForwardIcon`, `CheckCheckIcon`) in `src/client/components/Icons.tsx`.
- **Zero schema migrations:** `DEXIE_SCHEMA_VERSION = 1` and D1 Drizzle migrations remain unchanged.

### 4. CLI Verification Results

| Command / Check | Result | Notes |
| :--- | :--- | :--- |
| `npm run format:check` | PASS | All matched files formatted with Prettier |
| `npm run typecheck` | PASS | `cf-typegen` + `client`, `sw`, `worker`, and `node` tsconfigs all exit 0 |
| `npm run lint` | PASS | 0 errors, 0 warnings |
| `npm test` | PASS | **46/46 test files, 186/186 tests** (`unit`: 153/153, `worker` in `workerd`: 33/33) in `12.55s` |
| `npm run build` | PASS | Worker `350.49 kB` (`82.26 kB` gzip); client precache 14 entries (`1049.25 KiB`); `index-*.js` `1,011.65 kB` (`255.53 kB` gzip); `sw.js` generated |
| Static security & purity scans | PASS | `PUSH_HITS=0`; `SRC_EVAL_HITS=0`; `WORKER_LEAK=False`; `FILES_SCANNED=238 SECRET_HITS=0` |
| `code-review` (Standards + Spec) | PASS | Parallel two-axis review pinned to `29c7e3c`; all High/Medium/Low actionable findings fixed with regression tests |

### 5. Known Caveats & Notes for Phases 9–12

- **Client bundle size:** `dist/client/assets/index-*.js` is now `1,011.65 kB` (`255.53 kB` gzip). Phase 10 should code-split Chart.js cleanly while precaching chart chunks for 100% offline use.
- **No push permissions:** Verified zero `Notification.requestPermission`, `new Notification`, `pushManager`, `VAPID`, `DurableObject`, or `scheduled(` handlers in `src/`.
- **Hooks ready for Phases 11–12:** Call `useReminderEngine().actions.setBackupReminderSource({ lastBackupAt, daysThreshold: 7, actionLabel: 'Back Up Now', onAction })` once local JSON / Google Drive backup metadata is available; until then, zero weekly backup banners emit.


---

## Phase 9: Home Screen Dashboard Bento & Savings Center

- **Status:** Completed (all CLI verification checks passing; manual browser/PWA verification pending user execution)
- **Completion Date:** 2026-12-30
- **Approach:** Pure Phase 3 view-model wrappers (`dashboard-view-model.ts`, `savings-service.ts`), Operate-mode responsive bento architecture, static `web-design-guidelines` review pass (fixed semantic `<ul>/<li>/<button>` for Hero wallet pills, clean `<dt>` note structure in `HeroBreakdownDrawer`, `min-w-0` grid-blowout guards across bento cards/tracks, clearer `Liquid`/`Inv` labels in desktop Savings Ledger, and guaranteed solid card surface contrast in `WealthHeader`), SSR Privacy Mask audit test (`tests/ui/phase9-privacy-mask.test.tsx`), and real `workerd` D1 sync test (`tests/worker/phase9-sync.test.ts`).

### 1. Summary of Everything Implemented

- **Module 9 — Home Screen Dashboard Bento (`/`):**
  - Replaced `HomeQuickLogView` with `HomeDashboardView` preserving Mobile-first DOM/focus order: conditional top slots (`ReminderBannerContainer` → `ReviewRitualCard`) → full-width horizontal `HeroCard` → `md:grid-cols-2` Monthly Pulse Row (`MonthlySavingsCard` + `GoalAlertCard`) → `lg:grid-cols-12` Lower Bento (`lg:col-span-8` Quick-Add Grid w/ `PinnedSubCategoryTiles columns="two_column"` & `QuickTemplatesStrip`, `lg:col-span-4` `UpcomingBillsTuitionStrip`).
  - **Hero Card & Transparent Formula 1 Breakdown (`HeroBreakdownDrawer`):** Tappable balance trigger opens responsive bottom-sheet / side-drawer reconciling `Opening Rollover + Introduced Opening Balance (>0) + On-Budget Income − On-Budget Expense − Net Transfers to Off-Budget − Net Lending Outflow (expandable sub-breakdown) ± On-Budget Balance Adjustments = Closing On-Budget Balance`, plus explicit footnote whenever `OffBudgetIncome_M > 0`, defensive drift/unlinked-debt warnings, and Safe to Spend derivation.
  - **Signed Safe to Spend & Historical Wallet Pills:** `SafeToSpend_M` never clamped (red when negative; overdue prior-month bills excluded with clear indicator). Scrollable Bengali-safe On-Budget wallet pills derive strictly from the selected `monthKey`'s month-end balances (`computeMonthlySummary`), including archived On-Budget wallets only when `balancePaisa !== 0` (muted with `(Archived)`) so visible pills always sum to Hero `On-Budget Balance`.
  - **Direct Hero CTAs:** `+ Add Money` → `useIncomeDrawer().actions.openNewIncome()`, `Transfer` → `useTransferDrawer().openNewTransfer()`, plus top `New Expense` button and preserved desktop keyboard shortcuts (`N`, `I`, `T`, `/`, `P`, `Esc`).
  - **Monthly Pulse Row:** `MonthlySavingsCard` shows `Net Savings`, `Savings Rate %` (over `TotalIncome_M`), `Saved`/`Withdrawn` strip, target progress bar + streak badge, `Savings Center` deep-link, and conditional **All-Time Total Wealth & Liquid Savings** strip driven by `appPreferences.showAllTimeSavingsOnHome` (new checkbox toggle added in `More / Settings → General → Accounting Rules`). Paired side-by-side with Phase 8's `GoalAlertCard` (`h-full`).
- **Module 5 — Savings Center (`/wallets?tab=savings`):**
  - Added `'savings'` sub-tab to `WalletsView` (keeping Mobile bottom bar strictly at 5 tabs) and replaced the reserved dashed `Savings Center & Sinking Funds` card on `/wallets` Overview with a live summary card (`Net Savings`, `Emergency Fund Runway`, `Total Wealth`, active/over-allocated Sinking Funds badge, and **Open Savings Center** CTA).
  - **3-Part Wealth Header (`WealthHeader`):** Clean A6 separation between **Liquid Savings**, **Investments**, and **Total Wealth** (+ defensive warning if `conservation.reconciliationDriftPaisa !== 0`).
  - **Withdrawal Transparency (`WithdrawalTransparencyCard`):** `Saved`, `Withdrawn`, and `Net Savings` with *Liquid* vs *Investments* flow sub-lines, `Savings Rate %` over `TotalIncome_M`, conditional footnotes (direct Off-Budget Income, PRD L157 included/excluded direct repayments, Off-Budget charges/payable repayments, internal `Savings ↔ Investments` moves), target bar, streak badge, and `Transfer` CTA.
  - **Emergency Fund Runway (`EmergencyRunwayCard`):** Strictly vs `LiquidSavingsBalance` across up to 3 completed months of `Essential` expenses (`—` when 0 completed months; optional `totalWealthRunwayMonths` footnote when Investments exist).
  - **Sinking Funds CRUD (`SinkingFundsSection` + `CreateSinkingFundDrawer` / `EditSinkingFundDrawer`):** All writes routed via `getDefaultSyncOutbox()`. Live `Unallocated Savings` strictly vs `LiquidSavingsBalance`; non-blocking amber over-allocation warning (never blocks save); `computeProjectedSinkingAllocation` prevents double-counting when editing active goals and leaves active totals untouched when editing archived goals; Move Up/Down reorder, Edit, Archive/Restore, Delete (`ConfirmDialog`).
  - **Month-by-Month Savings Ledger (`SavingsLedgerSection`):** Newest-month-first (`toReversed()`), highlights active `monthKey`, semantic `<table>` on desktop (`hidden md:block`) transforming to stacked cards on mobile (`md:hidden`) for zero horizontal overflow at `390×844`.
- **Full Privacy Mask Hygiene:** Every monetary figure, breakdown line, wallet pill, drawer preview, target %, savings rate %, and tone check suppresses numeric/sign leaks when Privacy Mask is ON (verified via SSR `renderToStaticMarkup` test).

### 2. Shared Bento, Layout & Card Tokens (for Phase 10 Analytics Continuity)

Defined in **`src/client/components/bento-tokens.ts`**:

| Token | Value / Usage |
| :--- | :--- |
| `BENTO_STACK` | `space-y-5` (vertical cadence between major bento bands) |
| `BENTO_PULSE_GRID` | `grid grid-cols-1 gap-4 md:grid-cols-2` (2-up summary/chart rows) |
| `BENTO_LOWER_GRID` | `grid grid-cols-1 gap-4 lg:grid-cols-12` (asymmetric `8/4` desktop split) |
| `BENTO_WEALTH_GRID` | `grid grid-cols-1 gap-4 sm:grid-cols-3` (3-up KPI/wealth strips) |
| `BENTO_CARD` | `min-w-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5` |
| `BENTO_CARD_HERO` | `min-w-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-elevated)] p-5 sm:p-6` |
| `BENTO_SUBTLE_STRIP` | `rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-panel)] px-3.5 py-2.5` (inner surface separation without nested card borders) |
| `BENTO_DIVIDER_TOP` | `border-t border-[var(--border-subtle)] pt-3` |
| `BENTO_HEADING` / `BENTO_META` | `text-sm font-semibold` / `text-xs text-[var(--text-muted)]` |
| `BENTO_METRIC_HERO` / `BENTO_METRIC_CARD` | `text-3xl sm:text-4xl` / `text-2xl` `font-semibold tracking-tight tabular-nums` |

### 3. New & Modified Key Paths

- **New:** `src/client/components/bento-tokens.ts`, `src/client/features/dashboard/{dashboard-view-model.ts,HeroCard.tsx,HeroBreakdownDrawer.tsx,MonthlySavingsCard.tsx,HomeDashboardView.tsx}`, `src/client/features/savings/{savings-service.ts,WealthHeader.tsx,WithdrawalTransparencyCard.tsx,EmergencyRunwayCard.tsx,SinkingFundDrawer.tsx,SinkingFundsSection.tsx,SavingsLedgerSection.tsx,SavingsCenterView.tsx}`, `tests/unit/dashboard-view-model.test.ts`, `tests/unit/savings-service.test.ts`, `tests/ui/phase9-privacy-mask.test.tsx`, `tests/worker/phase9-sync.test.ts`.
- **Modified:** `src/client/components/Icons.tsx` (`PiggyBankIcon`, `TrendingUpIcon`), `src/client/hooks/useFinPulseData.ts` (added `useSavingsGoals()`, confirmed `useAccountingSnapshot()` already subscribes to `db.savingsGoals`), `src/client/features/transactions/PinnedSubCategoryTiles.tsx` (`columns?: 'default' | 'two_column'`), `src/client/features/goals/GoalAlertCard.tsx` (`className?`), `src/client/features/wallets/WalletsView.tsx` (`'savings'` tab + live overview card), `src/client/routes/StubViews.tsx` (`HomeDashboardView` + `showAllTimeSavingsOnHome` toggle), `src/client/App.tsx` (`tab=savings` URL parsing), `vitest.config.ts` & `tsconfig.client.json` (wired `tests/ui/**/*.test.tsx` with full DOM/JSX strict type-checking while keeping `tsconfig.node.json` DOM-free).

### 4. CLI Verification Results

| Command / Check | Result | Notes |
| :--- | :--- | :--- |
| `npm run format:check` | PASS | All matched files formatted with Prettier |
| `npm run typecheck` | PASS | `cf-typegen` + `client` (incl. `tests/ui`), `sw`, `worker`, and `node` tsconfigs all exit 0 |
| `npm run lint` | PASS | 0 errors, 0 warnings |
| `npm test` | PASS | **50/50 test files, 196/196 tests** (`unit` + `ui` + `worker` in `workerd`) in `12.01s` |
| `npm run build` | PASS | Worker `350.49 kB` (`82.26 kB` gzip); client precache 14 entries (`1127.34 KiB`); `index-*.js` `1,089.33 kB` (`271.69 kB` gzip); `sw.js` generated |
| Static security & purity scans | PASS | `WORKER_LEAK=False`; `SRC_EVAL_HITS=0`; `FILES_SCANNED=261 SECRET_HITS=0` |
| `web-design-guidelines` static review | PASS | Semantic pill `<ul>/<li>/<button>`, `<dt>` structure, `min-w-0` grid guards, `Liquid`/`Inv` clarity, solid card surface contrast |

### 5. Known Caveats & Hooks Ready for Phases 10–11

- **Bundle size / code-splitting note:** `dist/client/assets/index-*.js` is now `1,089.33 kB` (`271.69 kB` gzip). Phase 10 MUST code-split Chart.js cleanly (`React.lazy` / dynamic import) while ensuring `vite-plugin-pwa` precaches the chart chunk for 100% offline launch.
- **Zero schema migrations:** `DEXIE_SCHEMA_VERSION = 1` and D1 Drizzle migrations remain unchanged (`savings_goals` and `app_preferences.show_all_time_savings_on_home` already existed from Phase 1).
- **Hooks Ready:**
  - **Phase 10 (Offline Analytics):** Import shared layout/card classes from `src/client/components/bento-tokens.ts`; reuse `useAccountingSnapshot()`, `computeFullAccountingState`, `usePrivacyMask()`, `<MoneyAmount />`, and Phase 6's `<TransactionRow />` for tap-to-drill lists.
  - **Phase 11 (Trash, PIN, Backup & Consolidated Settings):** `softDeleteSavingsGoal` tombstones (`deletedAt !== null`) are ready for 30-day Trash listing/restoration alongside transactions; `appPreferences.showAllTimeSavingsOnHome` and `savingsGoals` are already included in `SYNC_ENTITY_ORDER` and `syncedSnapshotV1Schema`.


---

## Phase 10: Offline Monthly Analytics, Charts & Money Waste Detector

- **Status:** Completed (all CLI verification checks passing; manual browser/PWA/offline verification pending user execution)
- **Completion Date:** 2026-12-30
- **Approach:** Pure DOM-free Phase 3 adapter (`analytics-adapter.ts`), tree-shaken Chart.js v4.6.4 + `react-chartjs-2` v6.0.2 code-split behind `React.lazy` & precached by Workbox `injectManifest`, zero new npm dependencies, strict Privacy Mask (`****`) across Canvas ticks/tooltips/data labels/KPIs/percentages/SSR, static `web-design-guidelines` review pass (`aria-pressed` on interactive chart/waste buttons, `formatMonthLabel` on consecutive overspend ranges, threshold input masked & disabled while Privacy Mask is ON, `SubmitEvent` React 19.3 typing), and CLI-only verification (no browser launched).

### 1. Summary of Everything Implemented

- **Code-Split Offline Chart.js Infrastructure (`src/client/features/analytics/charts/`):**
  - `registerCharts.ts`: Tree-shaken Chart.js v4 registration (`ArcElement`, `BarController`, `BarElement`, `LineController`, `LineElement`, `PointElement`, `CategoryScale`, `LinearScale`, `Tooltip`, `Legend`, `Filler`, plus local `fpMaskedDataLabelsPlugin`).
  - `analytics-theme.ts` (DOM-free pure light/dark fallbacks & goal tone mappers) + `readAnalyticsChartTheme.ts` (live CSS custom-property reader redrawing cleanly on theme toggle) — zero CDN fonts/scripts.
  - `analytics-chart-utils.ts` (DOM-free pure tick/tooltip/data-label helpers) + `usePrefersReducedMotion.ts` (SSR-safe `matchMedia` hook disabling Chart.js animations under `prefers-reduced-motion`).
  - **`fpMaskedDataLabelsPlugin` / `drawMaskedDataLabels`:** Zero-dependency local `afterDatasetsDraw` plugin reading live `{ isMasked, labels, textColor, axis }` directly from `chart.options.plugins.fpMaskedDataLabels` on every draw (zero stale closures when pressing `P` or toggling Light/Dark theme). Positions negative vertical bar labels cleanly below the bar inside canvas bounds (`layout.padding.bottom = 24`).
- **Pure Data Adapter & Live Drill-Down State (`analytics-types.ts`, `analytics-adapter.ts`):**
  - Calls `computeFullAccountingState(snapshot, monthKey, { todayLocalDate })` once per render and verifies exact integer-paisa reconciliation deltas vs. the KPI strip (`categorySumDeltaPaisa`, `essentialWantDeltaPaisa`, `walletSpendingDeltaPaisa`, `dailyTrendDeltaPaisa`, `incomeDeltaPaisa`, `savingsBarSignedDeltaPaisa`, `savingsConservationDriftPaisa`).
  - **Exact Formula 5 `Savings` Bar Parity:** Excludes internal `Savings ↔ Investment` transfers and mirrors `debtEntry.countsTowardMonthlySavings ?? preferences.includeDirectRepaymentsInMonthlySavings` for direct Off-Budget receivable repayments (verified 1:1 in unit tests for both L157 OFF and ON).
  - **Live Derived Drill-Down:** `AnalyticsView` stores only minimal `DrillDownKey` descriptors and resets both `drillDownKey` and Donut `activeParentId` whenever `monthKey` changes (React 19 adjust-state-during-render, zero `useEffect` cascade). Every edit/delete/undo recomputes totals, labels, and matching `transactionIds` live, auto-closing the panel cleanly if a drilled slice becomes empty.
- **Monthly KPI Strip (`AnalyticsKpiStrip.tsx`):** `Opening Rollover` (+ `introducedOpeningBalancePaisa` footnote when `> 0`), `Total Income` (+ `offBudgetIncomePaisa` footnote when `> 0`), `On-Budget Expense` (+ MoM badge gracefully omitted when prior month is `৳0`), `Net Savings` (`Savings Rate %` over `TotalIncome_M`), and `Closing Balance`.
- **6 Offline Chart.js Visualizations (`AnalyticsChartsSection.tsx`):**
  1. `CategoryDonutChart`: Parent → Sub-Category Donut drill-down w/ breadcrumb back button + accessible slice buttons.
  2. `DailySpendingChart`: Day 1–31 bars + dashed `Daily Limit` (when set) / `Daily Avg` line + automatic Rose spike highlights (`2n * amount > 3n * ref`) + spike-day jump buttons.
  3. `CashflowGroupedBarChart`: Selected-month 3 bars (`Total Income`, `On-Budget Expense`, `Net Savings` supporting negative bars below `৳0`) w/ `fpMaskedDataLabels` and Off-Budget Income footnote.
  4. `WalletSpendingChart`: Horizontal bar chart ranked descending (Bengali UTF-8 safe, masked X-axis ticks & data labels).
  5. `GoalNeutralizationChart`: Multi-month (`6M`/`1Y`) bars with non-color icon cues (`Emerald` On Track, `Blue` Neutralized + scale icon, `Amber` Partial + scale icon, `Rose` Over/Unadjusted/Pending + alert icon, `Slate` No Limit) + click-to-drill & `"Open <Month>"` jump button.
  6. `MultiMonthTrendCharts`: Side-by-side `6M`/`1Y` `Income vs. Expense Trend` line and `Cumulative Wealth Growth` curve (`Total Wealth` solid vs. `Liquid Savings` dashed).
- **Money Waste & Leakage Detector (`WasteDetectorSection.tsx`):**
  - `Essential vs. Want` line-item split (neutral 50/50 bar + `****` % when masked) with click-to-drill buckets.
  - Configurable `Micro-Leakage` (default `want_only <= ৳50`, instant `Want Only` / `All` toggle + draft threshold input w/ **Apply** persisted to synced `appPreferences` via `upsertAppPreferences`; label/value/button masked & disabled while Privacy Mask is ON).
  - `Recurring Overspend Callouts` (2+ consecutive months over effective cap after single-month reallocations, formatted with `formatMonthLabel`).
  - Receipt-level `Top 5 Biggest Expenses` (split bills counted once) with click-to-drill + direct Edit action.
- **Tap-to-Drill (`AnalyticsDrillDownPanel.tsx`):** Reuses Phase 6 `<TransactionRow />` (`openEditTransaction`, `softDeleteTransactionWithLinks`, `restoreDeletedTransaction`, `useUndoToast`), renders honest split-receipt reconciliation notes whenever line-item slices include split receipts, and supports `"Open <Month>"` navigation on multi-month goal bars.
- **Route, ErrorBoundary & URL Hygiene (`StubViews.tsx`, `App.tsx`, `ChartErrorBoundary.tsx`):** Lazy-loads `AnalyticsView` + `AnalyticsChartsSection` inside `ChartErrorBoundary` + `<Suspense>`; syncs `?window=6|12` while preserving `?month=YYYY-MM` and clears `?window=` when navigating away from `/analytics`. Added `TrendingDownIcon` & `PieChartIcon` to `Icons.tsx`.

### 2. Chart.js Code-Split & Offline SW Precache Verification

| Artifact | Raw Size | Gzip Size | Chart.js Present | In `dist/client/sw.js` |
| :--- | :--- | :--- | :--- | :--- |
| `dist/client/assets/index-BYR1NLIi.js` (Home / shell) | `1,090.84 kB` (`1,090,845 B`) | `272.20 kB` | **`False`** (off critical path) | Yes |
| `dist/client/assets/AnalyticsView-DYCdeWCf.js` | `36.42 kB` (`36,426 B`) | `9.17 kB` | No (lazy view wrapper) | **`True`** |
| `dist/client/assets/AnalyticsChartsSection-B2R_Idkp.js` | `233.56 kB` (`233,565 B`) | `77.29 kB` | **`True`** (`HAS_PLUGIN=True`) | **`True`** |
| `dist/finpulse/index.js` (Cloudflare Worker) | `350.49 kB` | `82.26 kB` | `WORKER_LEAK=False` | N/A |

- **SW Precache Manifest:** `16 entries (1393.33 KiB)` (up from Phase 9's `14 entries (1127.34 KiB)` — both lazy Analytics chunks precached for 100% offline use).

### 3. CLI Verification Results

| Command / Check | Result | Notes |
| :--- | :--- | :--- |
| `npm run format:check` | PASS | All matched files formatted with Prettier |
| `npm run typecheck` | PASS | `cf-typegen` + `client` (incl. `tests/ui`), `sw`, `worker`, and `node` (DOM-free!) all exit 0 |
| `npm run lint` | PASS | 0 errors, 0 warnings |
| `npm test` | PASS | **53/53 test files, 211/211 tests** (`unit` + `ui` + `worker` in `workerd`) in `15.27s` |
| `npm run build` | PASS | Worker `350.49 kB`; lazy Analytics & Chart.js chunks split cleanly & precached |
| Static security & purity scans | PASS | `HAS_CHARTJS=False` on main chunk; `IN_SW=True` on both lazy chunks; `WORKER_LEAK=False`; `SRC_EVAL_HITS=0`; `FILES_SCANNED=283 SECRET_HITS=0` |
| `web-design-guidelines` static review | PASS | `aria-pressed` added on chart/waste buttons, `formatMonthLabel` on callout ranges, masked/disabled threshold input under Privacy Mask, `SubmitEvent` typing |

### 4. New Tests Added

- `tests/unit/analytics-adapter.test.ts` (7 tests: KPI/chart/split/Top 5 reconciliation, internal `Savings ↔ Inv` exclusion, L157 OFF/ON Savings bar parity, Parent→Sub sums & fallback, live drill-down auto-close, Micro-Leakage `want_only`/`all` + threshold + `fake-indexeddb` persistence, Journey 4 Neutralization classification, 2+ consecutive months overspend honoring single-month reallocations, MoM omission on `৳0` prior month, `6M`/`1Y` curves & Liquid vs. Wealth separation).
- `tests/unit/analytics-chart-privacy.test.ts` (5 tests: Y/X tick mask, tooltip mask w/ exact paisa unmasked, data label mask, DOM-free light/dark fallback theme, `drawMaskedDataLabels` dynamic options + negative bar positioning below `barBase`).
- `tests/ui/phase10-privacy-mask.test.tsx` (3 SSR tests auditing `AnalyticsKpiStrip`, `WasteDetectorSection`, and `AnalyticsDrillDownPanel` under `isMasked: true` — zero leaked `৳`, digits, negative signs, or `%` values).

### 5. Caveats & Hooks Ready for Phases 11–12

- **Zero schema migrations:** `DEXIE_SCHEMA_VERSION = 1` and D1 Drizzle migrations remain unchanged (`appPreferences.microLeakageThresholdPaisa` and `microLeakageMode` existed from Phase 1).
- **Hooks ready for Phases 11–12:**
  - **Phase 11 (Trash, PIN, Backup & Consolidated Settings):** `appPreferences.microLeakageThresholdPaisa` and `microLeakageMode` are already inside `SYNC_ENTITY_ORDER` / `syncedSnapshotV1Schema` and sync cleanly across backups; soft-deleted transactions from `AnalyticsDrillDownPanel` remain recoverable for 30-day Trash restoration.
  - **Phase 12 (Drive Backup & Security/Privacy Audit):** Audit Chart.js canvases, tooltips, axes, data labels, and Analytics controls live in browser alongside the rest of the app (static/SSR Privacy Mask coverage already locked by `tests/ui/phase10-privacy-mask.test.tsx` and `tests/unit/analytics-chart-privacy.test.ts`).


---

## Phase 11: 30-Day Recycle Bin, Local PIN Lock, Consolidated Settings & Layer 3 Portable Backups

- **Status:** Completed (all CLI verification checks passing; manual browser/PWA/Excel verification pending user execution)
- **Completion Date:** 2026-12-30
- **Approach:** Strict TDD Red → Green vertical slices across 6 public seams (`backup-crypto-and-envelope`, `backup-service`, `trash-service`, `pin-service`, `phase11-privacy-mask`, and real `workerd` D1 `phase11-sync-purge`), followed by parallel two-axis `code-review` (**Standards** + `web-design-guidelines` + Fowler 12-smell baseline, and **Spec** against Module 15, Confirmed Decisions Log #10, §2.4 & locked edge-case guards) pinned to `23c75cf`. All High/Medium/Low actionable findings were fixed and verified via CLI (zero browser launched).

### 1. Summary of Everything Implemented

- **Reusable Layer 3 Backup Core (`src/shared/backup/` + `src/client/features/backup/`):**
  - Pure, runtime-neutral Web Crypto & canonical JSON envelope (`format: "finpulse-backup"`, `schemaVersion: 1`, `exportedAt`, `timezone`, `encrypted`, `sha256Checksum`, `payload`) capturing strictly the 14 synced entities (`syncedSnapshotV1Schema`; zero device-local PIN/session secrets or server `drive_credentials`).
  - Zero-knowledge `PBKDF2-HMAC-SHA256` (`210,000` iterations, bounds-checked `100,000..2,000,000` on decrypt to block downgrade/DoS) + `AES-256-GCM` with random 16-byte salt & 12-byte IV via `crypto.getRandomValues()` and AAD binding (`schemaVersion`, `exportedAt`, `timezone`, `sha256Checksum`). Never trims passphrases on encrypt or decrypt (only rejects empty/whitespace-only on encrypt). Enforces a `25 MB` file-size cap before `JSON.parse`.
  - Pre-write validation verifies format, schema version, optional decryption, constant-time canonical SHA-256 checksum, 2-level category hierarchy, intra-snapshot unique keys, and `validateSplitGroup` **before** any Dexie write.
  - **Atomic Merge & Full Replace routed strictly through `src/client/sync/outbox.ts`:**
    - `mergeSyncedSnapshot`: idempotent LWW (`compareLww`: `updatedAt` + `deviceId`), inserts missing rows & updates older local rows marked dirty for sync, updates unique-key conflicts (`monthlyGoals.monthKey`, `recurringOccurrences.[ruleId+cycleKey]`, recurring `transactions.[recurringRuleId+recurringCycleKey]`) **in-place** under the existing local UUID (so D1 LWW push converges cleanly), blocks reparenting a local root category with children, strips imported IDs from `pendingCloudPurgeIds`, and never touches device-local `localState` settings.
    - `replaceSyncedSnapshot`: pre-validates snapshot, clears the 14 synced tables + stale `dirty:*` flags inside a single atomic Dexie `rw` tx (preserving all device-local PIN, `cachedProfile`, theme, privacy mask, cursor, and `deviceId` keys), resets imported `syncSeq` to `0`, bumps `updatedAt = nowIso` & `deviceId`, marks every imported row dirty for Phase 4 push, strips overlapping `pendingCloudPurgeIds`, catches any constraint error atomically as `BackupError('INVALID_PAYLOAD')`, and always notifies the sync coordinator (even for empty snapshots).
  - **Full Ledger CSV Export (`buildFullLedgerCsv`):** Reuses Phase 6's `buildHistorySearchIndex`, `filterAndGroupTransactions` (`dateRange: 'all'`), and `buildTransactionsCsv` verbatim — `\uFEFF` UTF-8 BOM, `\r\n` CRLF, Bengali UTF-8, unmasked numeric amounts with negative signs intact, split details, and text-only formula neutralization.
  - **Backups UI (`BackupsView.tsx`):** Clean `<DriveBackupSlot />` placeholder for Phase 12, Export JSON (with explicit zero-knowledge no-backdoor passphrase warning), Import JSON (`.json` picker, stale-file cancellation via `importGenRef`, inline passphrase prompt, counts/dates-only `BackupPreviewPanel`), Merge, and 2-step double-confirmed **Full Replace** (`FullReplaceConfirmModal` with `useShortcut('Escape')`, `isTopOverlay`, inline pre-replace safety backup download with `.catch()` error display, and typing `REPLACE`).
- **30-Day Recycle Bin (`src/client/features/trash/` + `POST /api/sync/purge-items`):**
  - Groups soft-deleted transactions with linked transfer fees deleted in the **same batch** (`fee.deletedAt === transfer.deletedAt`, preventing resurrection of fees removed earlier via `EditTransferDrawer`), matching split lines (`validateSplitGroup`), and linked deleted debt entries; surfaces standalone deleted `old_existing_due` debt entries, quick templates, savings goals, recurring rules, tuition students, contacts, wallets, and categories inside collapsible **"Other Deleted Items"**.
  - Countdown badge (`0..30` clamped, `"Expires today"` at `0`), 1-tap **Restore** routing through `restoreDeletedTransaction` / `outbox.restoreSyncedRecord` (preserving debt/split/recurring invariants and stripping restored IDs from `pendingCloudPurgeIds`), and **Delete Permanently** with `<ConfirmDialog />`.
  - **D1 Zombie-Row Guard & Child-Before-Parent Purge:** Added `POST /api/sync/purge-items` (Hono v5 `defineMiddleware` `requireAllowedOrigin` + Phase 2 auth cookie, strictly `deleted_at IS NOT NULL`, `<= 80` items/request, shared child-before-parent `NOT EXISTS` FK guards & `debt_entries ↔ debt_movement` cycle breaker) alongside unchanged `POST /api/sync/purge` (`retentionDays >= 30`). `permanentlyDeleteTrashRefs` captures unpushed/dirty tombstones inside `outbox.permanentlyDeleteLocalTombstones`, pushes them **first** when online, inspects `api.push` `results` (retaining rejected/conflicting items instead of silently dropping them), orders eligible items child-before-parent with paired debt/tx chunks, and atomically persists offline/failed items into `pendingCloudPurgeIds` (`enqueuePendingCloudPurgeItems`). `runAutoPurgeSweep` always flushes queued cloud deletes on reconnect even inside the 12h retention-sweep cooldown, and only stamps `lastAutoPurgeAt` after a clean online sweep.
- **Optional Local PIN Lock (`src/client/features/security/`):**
  - 4–6 digit PIN hashed device-locally with a fresh 16-byte CSPRNG salt and `PBKDF2-HMAC-SHA256` (`210,000` iterations), verified via portable constant-time byte XOR comparator (`constantTimeEqualHex`). Stored strictly in Dexie `localState` (never synced, never exported).
  - Auto-lock timeouts (`Immediate`, `1 min`, `5 min`, `15 min`), 5-attempt / 30s cooldown, Change/Disable (current PIN required), **Lock Now** button, honest casual-privacy-lock disclaimer (NOT full IndexedDB disk encryption).
  - Cold-boot neutral screen while reading `localState` (zero financial figure flash & zero PIN pad flash when disabled); `PinLockProvider` mounts strictly when `canAccessLocalApp` is true (keeping `SignInView` clean and unlocked); when locked, hard-blocks **all** 6 shortcuts (`N`, `I`, `T`, `/`, `P`, `Esc`) via `pushHardShortcutBlock` in `overlay-stack.ts`, sets `document.title = 'Locked · FinPulse'` (restoring route title cleanly on unlock), wraps the entire workspace (`UndoToastProvider`, drawers, `OnboardingGate`, `AppShell`, `SwUpdateToast`) in `inert` + `aria-hidden`, and renders `PinLockOverlay` outside at `z-[80]`.
  - **Forgotten-PIN Online Recovery (`pin-recovery.ts`):** Reuses existing fail-closed `POST /api/auth/google` (via `AuthProvider.signInWithGoogleIdToken`). Offline returns a friendly retry-when-online notice; `401`/`403` keeps PIN locked; `200 ok` clears strictly `pin*` keys in `localState` while preserving 100% of synced and unsynced (`dirty:*`) data.
- **Consolidated `More / Settings` Hub (`src/client/features/settings/SettingsView.tsx`):**
  - Extracted from `StubViews.tsx` into 8 accessible roving-tabindex tabs: `General` | `Categories` | `Recurring` | `Goals` | `Reminders` | `Security` | `Trash` | `Backups`.
  - `General` includes Profile/Sync/Re-auth (w/ live pending count, last synced, `Sync Now`, inline `Sign In Again` when expired, offline-guarded `Sign Out`), synced **Currency/Grouping/Decimals/Timezone** (`updateDisplayPreferences` w/ live `<MoneyAmount />` preview), Appearance (synced to `appPreferences.theme` when present), Accounting Rules (`includeDirectRepaymentsInMonthlySavings` + `showAllTimeSavingsOnHome`), Management Shortcuts (Categories, Quick Templates opening `<TemplatesManagerDrawer />`, Recurring, Goals, Reminders, Security, Trash, Backups, Review Ritual, conditional Setup Wizard), and Keyboard Shortcuts (reusing shared `formatShortcutKeycap`).
- **Out of Scope Honored (Phase 12):** Zero Google Drive OAuth `drive.file` code exchange, zero server refresh-token encryption, and zero Drive API calls exist in `src/`.

### 2. Exact Reusable Exports for Phase 12 (Consume Verbatim — Zero Duplication)

| Module | Exported Helpers / Types |
| :--- | :--- |
| `src/shared/backup` (re-exported via `src/shared`) | `BACKUP_FORMAT`, `BACKUP_ENVELOPE_SCHEMA_VERSION`, `BACKUP_MAX_FILE_BYTES`, `BACKUP_PBKDF2_ITERATIONS`, `BACKUP_MIN_PBKDF2_ITERATIONS`, `BACKUP_MAX_PBKDF2_ITERATIONS`, `BACKUP_SALT_BYTES`, `BACKUP_IV_BYTES`, `BACKUP_AES_KEY_BITS`, `BackupError`, `type BackupErrorCode`, `type EncryptedBackupPayload`, `type BackupEnvelope`, `type BuildBackupEnvelopeOptions`, `type DecodedBackup`, `type VerifyAndDecodeOptions`, `type BackupPreviewSummary`, `type EntityCountSummary`, `backupEnvelopeSchema`, `encryptedBackupEnvelopeSchema`, `unencryptedBackupEnvelopeSchema`, `encryptedBackupPayloadSchema`, `buildBackupEnvelope`, `parseBackupEnvelope`, `verifyAndDecodeBackup`, `validateSnapshotIntegrity`, `buildBackupPreview`, `encryptBackupPayload`, `decryptBackupPayload`, `computeSha256Hex`, `canonicalizeJson`, `derivePbkdf2KeyBits`, `constantTimeEqualBytes`, `constantTimeEqualHex`, `bytesToBase64`, `base64ToBytes`, `bytesToHex`, `hexToBytes` |
| `src/client/features/backup` (`index.ts`) | `exportSnapshotFromDb`, `exportBackupJson`, `inspectBackupFile`, `importBackupMerge`, `importBackupFullReplace`, `buildFullLedgerCsv`, `makeBackupFilename`, `makeFullCsvFilename`, `readLastLocalBackupAt`, `recordLocalBackupCompletedAt`, `subscribeToLocalBackupTimestamp`, `downloadJsonFile`, `DriveBackupSlot`, `type ExportBackupJsonResult`, `type InspectBackupResult`, `type BackupMergeResult`, `type BackupReplaceResult`, `type BackupTableMergeStats`, `type DriveBackupSlotProps` |
| `src/client/sync/outbox.ts` | `mergeSyncedSnapshot`, `replaceSyncedSnapshot`, `permanentlyDeleteLocalTombstones` (plus `SyncOutbox` instance methods) |
| `src/client/storage/pending-purge-queue.ts` | `readPendingCloudPurgeQueue`, `enqueuePendingCloudPurgeItems`, `stripRefsFromPendingCloudPurgeQueue`, `mergePurgeEntries`, `mergePendingCloudPurgeItems` |
| `src/client/components/date-format.ts` | `formatShortDateTime`, `formatLocalDateDisplay` |
| `src/client/shortcuts/shortcuts-context.ts` | `formatShortcutKeycap` |
| `src/client/components/overlay-stack.ts` | `pushHardShortcutBlock`, `popHardShortcutBlock`, `isHardShortcutBlocked` |

### 3. Settings Drive Slot & Weekly Backup Reminder Hook

- **Phase 12 Google Drive Slot Location:** `src/client/features/backup/DriveBackupSlot.tsx` (`data-slot="phase-12-drive-backup"`), mounted at the top of `src/client/features/backup/BackupsView.tsx` (pass `driveSlot={...}` prop from `SettingsView` or render directly inside `DriveBackupSlot`).
- **Local Backup Timestamp & Weekly Reminder Hook:** `Phase11MaintenanceBridge` in `src/client/App.tsx` reads `LOCAL_STATE_KEYS.lastLocalBackupAt` via `readLastLocalBackupAt(db)` + `subscribeToLocalBackupTimestamp(...)` and registers `{ lastBackupAt, daysThreshold: 7, actionLabel: 'Open Backups', onAction }` into Phase 8's `useReminderEngine().actions.setBackupReminderSource(...)`. Phase 12 can combine `max(lastLocalBackupAt, lastDriveBackupAt)` into this same bridge cleanly.

### 4. CLI Verification Results

| Command / Check | Result | Notes |
| :--- | :--- | :--- |
| `npx hono routes src/worker/index.ts` | PASS | 9 routes registered incl. `/api/sync/push`, `/pull`, `/purge`, `/purge-items` |
| `npm run format:check` | PASS | All matched files formatted with Prettier |
| `npm run typecheck` | PASS | `cf-typegen` + `client` (incl. `tests/ui`), `sw`, `worker`, and `node` (DOM-free!) all exit 0 |
| `npm run lint` | PASS | 0 errors, 0 warnings |
| `npm test` | PASS | **59/59 test files, 234/234 tests** (`unit` + `ui` + `worker` in `workerd`) in `12.66s` |
| `npm run build` | PASS | Worker `353.37 kB` (`82.92 kB` gzip); `AnalyticsView` `36.44 kB` & `AnalyticsChartsSection` `233.56 kB` remain code-split & precached (`16 entries`, `1489.67 KiB`); main chunk `1,188.52 kB` (`295.54 kB` gzip) |
| `npx wrangler deploy --dry-run` | PASS | `345.09 KiB` / `80.53 KiB` gzip upload; 17 asset files; exit 0 |
| Static security & leak scans | PASS | `WORKER_LEAK=False`; `MAIN_HAS_CHARTJS=False`; `SW_HAS_CHART=True`; `SW_HAS_ANALYTICS=True`; `SRC_EVAL_HITS=0`; `Math.random` only in Phase 4 backoff jitter (`coordinator.ts:139`); zero Drive OAuth/API calls in `src/`; `FILES_SCANNED=310 SECRET_HITS=0` |
| `code-review` (Standards + Spec) | PASS | Parallel two-axis review pinned to `23c75cf`; all High/Medium/Low actionable findings & `web-design-guidelines` items fixed with regression tests |

### 5. Caveats & Notes for Phase 12

- **Zero schema migrations:** `DEXIE_SCHEMA_VERSION = 1` and D1 Drizzle migrations remain unchanged (`localState` stores all new device-local keys cleanly; `drive_credentials` already exists from Phase 1).
- **Full Replace extra cloud rows caveat:** Atomic Full Replace swaps the 14 synced Dexie tables locally, resets imported `syncSeq` to `0`, bumps `updatedAt = nowIso`, and marks every imported row dirty for Phase 4 push. Extra D1 rows whose IDs are *absent* from an older backup are not automatically wiped on D1 during push (clearly warned in the Step 1 confirmation modal; matches Phase 4's non-destructive LWW contract).
- **Client bundle size:** `dist/client/assets/index-*.js` is `1,188.52 kB` (`295.54 kB` gzip) with Chart.js staying cleanly off the critical path.
- **Offline permanent delete caveat:** `pendingCloudPurgeIds` retains minimal tombstones for deleted `syncSeq > 0` / dirty rows so reconnect flushes push tombstones before calling `/api/sync/purge-items`. While local `dirty:*` clears on local hard delete, an in-flight pull started right before permanent delete could briefly restore the row locally before D1 purges it.
- **Passphrase whitespace:** Passphrases are never silently trimmed on encrypt or decrypt; leading/trailing spaces are significant.



---

## Phase 12: Layer 2 Google Drive Snapshot Backup & Security/Privacy Audit Pass

- **Status:** Completed (all CLI verification checks passing; manual browser/PWA/OAuth verification pending user execution)
- **Completion Date:** 2026-12-30
- **Approach:** Reused Phase 11's backup envelope, `PBKDF2 + AES-256-GCM` encryption, SHA-256 verification, and Merge/Replace importer verbatim; added fail-closed server-side Google Drive endpoints under `/api/drive/*` behind Phase 2's `finpulse_session` middleware; wired Google Identity Services `initCodeClient` (`ux_mode: 'popup'` + same-origin redirect fallback); completed a full static Security, Privacy Mask, HTTP Header/CSP & Public-Repo Hygiene audit plus parallel two-axis `code-review` (**Standards** + `web-design-guidelines` + Fowler 12-smell baseline, and **Spec**) pinned to `6eeaa14`. Zero browser launches; zero schema migrations; zero new npm dependencies.

### 1. Summary of Everything Implemented

- **Server Drive Endpoints (`src/worker/drive/*`, `src/worker/security-headers.ts`, `src/worker/index.ts`):**
  - All 8 `/api/drive/*` endpoints sit strictly behind Phase 2's default-deny `finpulse_session` cookie middleware (returning `401` unauthenticated) and share `requireAllowedOrigin` (hoisted to `src/worker/auth/middleware.ts`) on all mutating routes (`403` cross-origin):
    - `GET /api/drive/status` — public metadata only (`configured`, `connected`, `folderName`, `lastBackupAt`, `lastBackupFileId`, `lastBackupChecksum`, `scope`); never returns ciphertext, IV, or refresh tokens.
    - `POST /api/drive/oauth/start` — mints HMAC-SHA256-signed CSRF `state` and sets `HttpOnly; SameSite=Lax` cookie (`finpulse_drive_oauth_state`, 10m TTL, path `/api/drive/oauth/callback`).
    - `POST /api/drive/oauth/exchange` — exchanges popup auth code (`redirect_uri: 'postmessage'`) for non-sensitive `drive.file` scope, encrypts the returned refresh token at rest in D1 `drive_credentials` via `AES-256-GCM` with random 12-byte IV & AAD (`keyVersion`, `scope`) using Worker secret `DRIVE_TOKEN_ENCRYPTION_KEY`, returns `409 missing_refresh_token` if Google omits it.
    - `GET /api/drive/oauth/callback` — same-origin redirect fallback (`${origin}/api/drive/oauth/callback`), clears `finpulse_drive_oauth_state` with `Cache-Control: no-store` on **every** exit path (success, invalid/expired state, `access_denied`, missing refresh token, exchange/storage error), mapping omitted `refresh_token` cleanly to `/settings?section=backups&drive=error&code=missing_refresh_token`.
    - `GET /api/drive/snapshots` — **read-only** discovery of existing visible `FinPulse Backups` folder when `drive_folder_id` is `null` in D1 (caches if found; returns `{ snapshots: [], folderId: null }` if absent; never creates a folder on read).
    - `POST /api/drive/snapshots` — bounds streamed outer JSON wrapper (`DRIVE_MAX_SNAPSHOT_BYTES * 2 + 64 KiB`) via `readBoundedUtf8Stream` (preventing false `413`s from escaped quotes and guarding chunked bodies), enforces exact UTF-8 byte length (`15 MiB` via `TextEncoder.encode(...).byteLength` for 3-byte Bengali characters), validates Phase 11 envelope header metadata, finds-or-creates visible `FinPulse Backups` folder, uploads multipart JSON (retrying once if cached folder vanished), and updates server-only `lastBackupAt` / `lastBackupChecksum` metadata.
    - `GET /api/drive/snapshots/:fileId` — read-only folder lookup fallback when `drive_folder_id` is `null`, verifies snapshot belongs to `FinPulse Backups` (`404` otherwise), streams response body directly with `15 MiB` cap and strict API security headers.
    - `DELETE /api/drive` — best-effort upstream Google token revocation + deletes D1 `drive_credentials` row cleanly without touching Phase 2's login session cookie or offline workspace access.
  - Revoked/corrupted refresh tokens (`invalid_grant` or decrypt failure) delete the stale `drive_credentials` row and return `409 drive_token_revoked` so the client prompts clean reconnection.
  - `drive_credentials` remains strictly excluded from `SYNCED_TABLES`, `SYNC_ENTITY_ORDER`, `/api/sync/pull`, Phase 11 JSON backups, and CSV exports.
  - Shared `toArrayBuffer` exported from `src/shared/backup/crypto.ts`; `src/worker/drive/crypto.ts` reuses Phase 11 Web Crypto base64/hex/constant-time helpers; `credentials-store.ts` performs atomic single-query `INSERT ... ON CONFLICT(id) DO UPDATE ... RETURNING *`.

- **Worker Secret-Variable Placeholder Names (`wrangler.jsonc` `secrets.required` + `npm run cf-typegen`):**
  - Existing: `ALLOWED_EMAIL`, `SESSION_JWT_SECRET`, `GOOGLE_CLIENT_ID`
  - Added for Phase 12: `GOOGLE_CLIENT_SECRET`, `DRIVE_TOKEN_ENCRYPTION_KEY` (32-byte base64 or 64-char hex)
  - Client build-time public ID: `VITE_GOOGLE_CLIENT_ID` (public OAuth Client ID only; zero secret values on disk or in repo)
  - Zero `.dev.vars` file left on disk (`DEV_VARS_EXISTS=False`).

- **Client OAuth Flow, UI Slot & Reminder Integration (`src/client/auth/`, `src/client/features/drive/`, `src/client/App.tsx`):**
  - Pure DOM-free GIS OAuth types placed in `src/client/auth/drive-oauth-types.ts` (duplicate `src/client/features/drive/drive-oauth-types.ts` removed).
  - `launchDrivePopupAuth` uses Google Identity Services `initCodeClient` with `ux_mode: 'popup'`, `scope: 'https://www.googleapis.com/auth/drive.file'`, `include_granted_scopes: false`, and omits `prompt: 'consent'` unless `missing_refresh_token` requires reconnect consent (preserving 100-live-token headroom). Handles `popup_failed_to_open` → explicit **“Continue with Redirect”** button (no auto-redirect losing user gesture) and `popup_closed` → cancelled state.
  - `drive-api-client.ts` consolidated around `fetchValidatedJson` and streams downloads via `readBoundedUtf8Stream` (aborting immediately above `15 MiB` UTF-8 bytes).
  - `DriveBackupPanel.tsx` mounted in `SettingsView.tsx` via `driveSlot` (`data-slot="phase-12-drive-backup"`): 1-tap **“Backup to Drive Now”** (optional zero-knowledge passphrase), Snapshot Browser (timestamps, sizes, `Encrypted` / `Plain JSON` badge), 1-tap **Restore** reusing Phase 11's `inspectBackupFile`, `BackupPreviewPanel`, `importBackupMerge`, `importBackupFullReplace`, and `FullReplaceConfirmModal` verbatim. Preserves `needs_reconnect` + consent prompt after `?drive=error&code=missing_refresh_token` even if a prior D1 credential row exists, guards stale async loads, omits internal env var names from user-facing copy, and satisfies `web-design-guidelines` (semantic `<section>`, inline field errors with `aria-invalid`/`aria-describedby`, `motion-reduce:animate-none`, `translate="no"` + `min-w-0` + `truncate` on filenames, non-conflicting `aria-live`).
  - `Phase11MaintenanceBridge` in `src/client/App.tsx` combines `max(lastLocalBackupAt, lastDriveBackupAt)` via `computeLatestBackupTimestamp` into Phase 8's `setBackupReminderSource` (deduplicated through `pushCombinedStatusRef`).

- **Strict CSP, External Theme Script & Security Headers (`public/_headers`, `public/theme-init.js`, `index.html`, `src/worker/security-headers.ts`):**
  - Moved pre-paint theme script from inline `index.html` into `public/theme-init.js` (non-immutable: `Cache-Control: public, max-age=0, must-revalidate`, precached by `sw.js`, ignored by ESLint).
  - Strict CSP applied identically to `public/_headers` and `app.notFound` SPA HTML fallback (`applyAssetSecurityHeaders`): `script-src 'self' https://accounts.google.com/gsi/client` (zero `'unsafe-inline'`), `form-action 'self' https://accounts.google.com` (supports redirect fallback), `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`.
  - API responses & streamed Drive downloads emit `Cache-Control: no-store`, `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, and common security headers.
  - **`Cross-Origin-Opener-Policy: same-origin` is explicitly omitted** on active headers so GIS popup `postMessage` works reliably.

### 2. Security, Privacy Mask & Public-Repo Hygiene Audit Verdict & Fixes Applied

| Audit Area | Verdict | Findings & Fixes Applied |
| :--- | :--- | :--- |
| Unsafe JS / DOM sinks (`eval`, `new Function`, `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `document.write`) | **PASS** | Zero hits across `src/`, `public/`, `scripts/`, `index.html`, `wrangler.jsonc`. |
| `localStorage` / `sessionStorage` & secret storage | **PASS** | `localStorage` holds only `finpulse:theme`, `finpulse:privacy-mask`, `finpulse:sidebar-collapsed`; `sessionStorage` holds preload-guard cooldown only. Zero OAuth/refresh/JWT tokens in browser storage. |
| Secrets, emails & git history (`git log -p --all`) | **PASS** | Zero real secrets, API keys, private keys, or personal emails in source, configs, `dist/`, or git history (test fixtures use `.invalid` / `.test` / `test-client-id.apps.googleusercontent.com` only). Internal env var names removed from `DriveBackupPanel` UI copy. |
| `Math.random` & logging hygiene | **PASS** | `Math.random` exists only in Phase 4 backoff jitter (`src/client/sync/coordinator.ts:139`). Worker `console.error` emits structured JSON tags with zero tokens/emails/secrets. |
| HTTP headers, CSP & COOP | **PASS** | Identical strict CSP on `public/_headers` and `app.notFound` SPA fallback; `form-action 'self' https://accounts.google.com`; non-immutable `/theme-init.js`; zero active `COOP: same-origin`. |
| **Privacy Mask full-app audit** | **PASS (fixed)** | Closed all discovered sign, percentage, bar-width, runway, and existence leaks while `isMasked === true`: `GoalAlertCard` (bar widths, `%`, `Early Warning`, plus `role="progressbar"` + `aria-*`), `TuitionBoardView` (`progressPercent`, `aria-valuenow`, bar width, `pendingTotalPaisa` amber tone), `WalletsView` (`balancePaisa`, `onBudgetTotalPaisa`, `displayedNetWorth`, `netSavingsPaisa`, `runwayMonths`, `isOverAllocated` badge, `pendingTotalPaisa` tone, plus `ArrowLeft`/`ArrowRight`/`Home`/`End` roving tabindex on `WALLET_TABS`), `TransactionRow` (`balance_adjustment` emerald/rose tone), `ReviewRitualWizard` (`wb.balancePaisa` rose tone, `formatLocalDateDisplay`, inactive tab `hover:`), `CashflowGroupedBarChart` (`hasNegative = false`, neutral Net Savings color, `Math.abs` bar geometry when masked), `HistoryView` (dynamic currency symbol on Min/Max labels, neutral combined total in masked date headers, input `hover:` border), `CategoriesView` (masked reallocation `+`/`-` prefixes, emerald/rose tones, `row.isOverspent` tone), `EmergencyRunwayCard` (masked runway months & hidden `hasInvestments` footnote), `SinkingFundsSection` & `SinkingFundDrawer` (hidden amber `"Over-allocated by ****"` banner), and `debt-invariants.ts` (removed raw `formatBdt(...)` from thrown error messages). |

### 3. CLI Verification Results

| Command / Check | Result | Notes |
| :--- | :--- | :--- |
| `npm run format:check` | PASS | All matched files formatted with Prettier |
| `npm run typecheck` | PASS | `cf-typegen` + `client` (incl. `tests/ui`), `sw`, `worker`, and `node` (DOM-free) all exit 0 |
| `npm run lint` | PASS | 0 errors, 0 warnings |
| `npm test` | PASS | **62/62 test files, 255/255 tests** (`unit` + `ui` + `worker` in `workerd`; `tests/worker/drive.test.ts`: 9/9, `tests/unit/drive-client.test.ts`: 7/7, `tests/ui/phase12-privacy-mask.test.tsx`: 5/5) |
| `npx hono routes src/worker/index.ts` | PASS | **17 routes** registered (health + 4 auth + 4 sync + 8 `/api/drive/*`) |
| `npm run build` | PASS | Worker `555.46 kB` (`126.42 kB` gzip); client main `1,222.61 kB` (`304.56 kB` gzip); `AnalyticsView` `36.42 kB` (`9.17 kB` gzip); `AnalyticsChartsSection` `233.60 kB` (`77.31 kB` gzip); SW precache `17 entries (1522.96 KiB)` incl. `theme-init.js` |
| `npx wrangler deploy --dry-run` | PASS | `542.45 KiB` / `122.83 KiB` gzip upload; 18 asset files; `DEV_VARS_EXISTS=False` |
| `dist/` & static security audit | PASS | `dist/client/theme-init.js` & `_headers` present; `theme-init.js` precached in `sw.js`; zero Chart.js in main chunk; zero browser-lib leaks in Worker; zero secrets/emails/env-var UI leaks in `dist/`; zero active `COOP: same-origin` |
| `code-review` + `web-design-guidelines` | PASS | Parallel two-axis review pinned to `6eeaa14`; all actionable Standards, Spec, UI/a11y, and Privacy Mask findings fixed and tested |

### 4. Known Caveats & Exact Pre-Production Checklist for Phase 13

- **Known caveats:**
  - `listSnapshotsInFolder` queries `pageSize: '50'` without `nextPageToken` pagination (acceptable for personal weekly snapshots; revisit if >50 snapshots accumulate in `FinPulse Backups`).
  - If the Phase 2 `finpulse_session` cookie expires mid-redirect during `GET /api/drive/oauth/callback`, fail-closed auth middleware returns JSON `401` and `finpulse_drive_oauth_state` naturally expires after its 10-minute TTL.
  - Client main bundle is `1,222.61 kB` (`304.56 kB` gzip) with Chart.js staying cleanly off the critical path.
  - Drive snapshot auto-deletion / retention pruning is intentionally not implemented (users manage old files inside their visible `FinPulse Backups` folder in Google Drive).
- **Phase 13 Pre-Production Checklist:**
  1. Provision production D1 database and apply Drizzle migrations (`0000_*.sql`, etc.) via CI/CD or Wrangler.
  2. Configure production Worker secrets via `wrangler secret put` (never commit values): `ALLOWED_EMAIL`, `SESSION_JWT_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `DRIVE_TOKEN_ENCRYPTION_KEY` (32 random bytes base64 or 64-char hex).
  3. Set build-time public env var `VITE_GOOGLE_CLIENT_ID` in CI/CD / deploy pipeline.
  4. In Google Cloud Console → OAuth 2.0 Client ID: register production origin in **Authorized JavaScript origins** (for GIS popup) **and** `https://<prod-domain>/api/drive/oauth/callback` in **Authorized redirect URIs** (for popup-blocked redirect fallback), verify `drive.file` non-sensitive scope, and keep OAuth consent screen publishing status / 100-live-token headroom documented.
  5. Ship Phase 13 Playwright E2E suite (incl. CSP violation assertion, popup/redirect mocked flows, Privacy Mask assertions), GitHub CI/CD pipeline, and live production cutover smoke test.


---

## Phase 13: End-to-End Verification, Full GitHub CI/CD, Performance Audit & Operations Runbook

- **Status:** Automated & CLI Scope Completed (all CLI verification checks passing; live GitHub CI/CD, Cloudflare production deploy, Google OAuth setup, PWA install/auto-update, Lighthouse, and 3-Layer DR drills **pending user execution** — zero browsers launched locally)
- **Completion Date:** 2026-12-30
- **Review Workflow:** Parallel two-axis `code-review` (**Standards** + Fowler 12-smell baseline, and **Spec** against `implementation_plan.md` §1.2, §1.4, Phase 13, §4 & `finpulse-prd-v1-1.md` §5, §7) pinned to commit `aa6fc13`. All actionable HIGH/MEDIUM/LOW findings fixed and locked down with unit contract tests before final verification.

### 1. Artifacts Created / Updated

| Path | Responsibility |
| :--- | :--- |
| `tsconfig.e2e.json`, `tsconfig.json`, `tsconfig.node.json`, `eslint.config.mjs`, `package.json`, `vitest.config.ts`, `vitest.bench.config.ts` | Isolated strict TypeScript project for Playwright E2E (`tsc -p tsconfig.e2e.json --noEmit` wired into `npm run typecheck`), Node-only globals on `playwright.config.ts`, isolated Vitest v5 Tinybench config (`npm run bench:perf`), release script aliases (`audit:release`, `smoke:prod`, `test:e2e`). Zero ESLint/TS/Zod/auth rule relaxations. |
| `playwright.config.ts` | Desktop (`1440×900`) & Mobile (`390×844`) Chromium config using `node tests/e2e/support/static-server.ts`, `PLAYWRIGHT_HTML_OPEN=never` style reporter (`open: 'never'`), `Asia/Dhaka` timezone. Executed strictly in GitHub Actions Ubuntu runners (never locally). |
| `tests/e2e/support/{static-server,mock-api,mock-gsi,fixtures,seed-builders}.ts` | Erasable-TS `node:http` server parsing `dist/client/_headers` verbatim (real CSP, `Cache-Control`, 404 on `/api/*` & missing `/assets/*`, path-traversal safe); stateful `MockFinPulseApi` matching real `src/shared/` Zod schemas (exact page-boundary pagination, idempotent `cmp === 0` syncSeq preservation, `extractEnvelopeHeaderSummary` Drive `schemaVersion`, unique natural-key conflicts); deterministic GIS mock strictly scoped to `https://accounts.google.com/gsi/**` and `<origin>/api/**` (never intercepts static assets or `/sw.js`); persistent Node-side CSP & `pageerror` listeners via `exposeFunction`. |
| `tests/e2e/{journeys-core,journey4-and-recurring,journey6-and-offline-pwa,analytics-privacy-trash,security-backup-export,responsive-and-theme}.spec.ts` | Authored-as-code E2E specs covering Journeys 1–6 (incl. `৳0` Income/Savings checks, Jan Red Alert `Overspent by ৳100` → Feb Neutralization, exact page-boundary cloud recovery), Split Transactions, dual-device offline `Auto-Deduct` dedup (waits for Device B push before asserting count `1`), offline SW reload (`/` + lazy `/analytics`), `vite:preloadError` guard (offline suppress + online single-reload cooldown), Donut parent→sub drill-down & rows, Trash restore, Privacy Mask (DOM + Chart.js canvas `aria-label` + reload), keyboard shortcuts (`N`/`I`/`T`/`/`/`P`/`Esc` + locked PIN block), PIN Lock & forgotten-PIN online recovery preserving unsynced data, Backup plain/encrypted JSON export, LWW Merge, 2-step `REPLACE` Full Replace, CSV UTF-8 BOM + Bengali + text-only formula neutralization + unprefixed negative `-75`, Drive mocked popup/upload/list/refresh, and `390×844` / `1440×900` Light/Dark overflow sweep. |
| `.github/workflows/ci.yml` | Public-repo least-privilege CI (`permissions: contents: read`, `node-version: '24'`, PR concurrency cancel): `verify` (`npm ci`, `cf-typegen`, `lint`, `format:check`, `typecheck` incl. E2E, `db:pragmas:check`, `npm test`, `bench:perf`, `build`, `audit:release`, `wrangler deploy --dry-run`) → `e2e` (builds with non-secret dummy `VITE_GOOGLE_CLIENT_ID`, installs Chromium in CI only, uploads failure artifacts 7d). |
| `.github/workflows/codeql.yml` | Least-privilege SAST (`javascript-typescript`, `build-mode: none`, PR/main + weekly cron, concurrency cancel on PR). |
| `.github/dependabot.yml` | Weekly `npm` (ignoring `@cloudflare/vite-plugin >=2.0.0` and `typescript >=7.0.0` per repo caveats) and `github-actions` updates. |
| `.github/workflows/deploy.yml` | Gated production deploy (`workflow_dispatch` or `push: [main]` when `vars.CLOUDFLARE_DEPLOY_ENABLED == 'true'`), `environment: production`, `cancel-in-progress: false`, step-scoped secrets (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_D1_DATABASE_ID`), public `vars.VITE_GOOGLE_CLIENT_ID`, PRAGMA check, build, `audit:release`, artifact-only D1 injection (`scripts/configure-deploy-d1.ts`), idempotent `wrangler d1 migrations apply --remote -y` (flag verified on Wrangler `4.177.0`), `wrangler deploy`, and retry-enabled `smoke-check.ts` + `curl` header checks. |
| `scripts/lib/release-checks.ts`, `scripts/audit-release.ts`, `scripts/configure-deploy-d1.ts`, `scripts/smoke-check.ts` | Erasable-TS CLI checks validating `wrangler.jsonc` (`observability.enabled`, `logs.enabled`, `traces.enabled`, `run_worker_first`, placeholder D1 UUID retained, zero secret `vars`), `public/_headers` + `dist/client/_headers` (strict CSP, revalidating `/sw.js`, `/manifest.webmanifest`, `/theme-init.js`, zero `COOP: same-origin`), Worker `< 64 MiB` & zero browser-lib leaks, static assets `< 20,000` / `< 25 MiB`, Chart.js split & SW precache, `skipWaiting` count `1`. |
| `tests/bench/perf-5000.bench.ts` | Vitest v5 Tinybench multi-year (2024–2026) **5,000-transaction** benchmark (snapshot built once outside hot loops; fixed ID `bench-crud-tx` for idempotent Dexie CRUD iterations). |
| `tests/unit/release-scripts.test.ts` | 6 unit tests covering JSONC stripping, observability/placeholder guards, `_headers`/COOP audit, built D1 patching, `static-server.ts` HTTP serving/404/SPA fallback, exact-boundary `MockFinPulseApi` pagination, idempotent retries, and Drive Zod contracts. |
| `tests/worker/d1-schema.test.ts` | Expanded `EXPLAIN QUERY PLAN` check across **all 14 synced tables** (both first-page and continuation `(sync_seq, id)` pull queries; zero `SCAN <table>`). |
| `docs/operations-runbook.md` | Zero-secret human runbook: GitHub Secret Scanning / Push Protection / Dependabot / `production` Environment / Branch Protection UI steps, Cloudflare D1 (`--location apac`, no `--update-config`) & 5 `wrangler secret put` commands, Google Cloud Console "In Production" unverified + `drive.file` non-sensitive badge + redirect URI setup, Android/Windows PWA install & live SW auto-update check, Layers 1 / 1b (7-day D1 Time Travel verified CLI commands) / 2 / 3 (Excel Bengali CSV) & forgotten-PIN drills, secret rotation table, and $0.00 daily headroom table. |

### 2. 5,000-Transaction Benchmark & Release Quota Audit Numbers

**Tinybench (`npm run bench:perf`, Node `v24.21.0` + `fake-indexeddb`, target `< 50 ms`):**

| Benchmark (5,000 tx, 2024–2026) | Mean | p75 | p99 | Throughput | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `buildHistorySearchIndex` | `12.67 ms` | `13.41 ms` | `23.70 ms` | `85.9 ops/s` | PASS |
| `filterAndGroupTransactions` (Bengali `'মানিব্যাগ'` + `want` + `#cox-bazar`) | `0.17 ms` | `0.15 ms` | `0.73 ms` | `6,631 ops/s` | PASS |
| `computeFullAccountingState` (36 months, all 6 PRD formulas) | `14.42 ms` | `14.73 ms` | `15.92 ms` | `69.5 ops/s` | PASS |
| Dexie CRUD cycle (`put`/`update`/`get`/soft-delete, fixed ID) | `1.72 ms` | `1.73 ms` | `2.75 ms` | `601.9 ops/s` | PASS |

**Release Bundle / Assets / PWA / Observability Audit (`npm run audit:release`):**
- **Worker bundle (`dist/finpulse/index.js`):** `555,464 B` (`542.45 KiB` / `0.530 MiB`, **`99.17%` headroom** under `64 MiB`), zero browser-lib leaks.
- **Static assets (`dist/client/` excl. `.assetsignore`):** `15` files (limit `20,000`), total `1,541.52 KiB`, largest `assets/index-DdJfV2Id.js` (`1.166 MiB`, limit `25 MiB`).
- **Code-split & SW precache:** `mainHasChartJs: false`; `AnalyticsView-DB-2-fHY.js`, `AnalyticsChartsSection-DkNGkM-f.js`, and `theme-init.js` all precached in `dist/client/sw.js` (`17 entries`, `1522.96 KiB`); `swSkipWaitingCount: 1`.
- **Observability & public config:** `observability.enabled`, `logs.enabled`, `traces.enabled` all `true`; tracked `wrangler.jsonc` retains zeroed placeholder `database_id`; zero secret `vars`; strict CSP & zero `COOP: same-origin`.

### 3. CLI Verification Results

| Command / Check | Result | Notes |
| :--- | :--- | :--- |
| `npm run format:check` | PASS | All matched files formatted with Prettier |
| `npm run typecheck` | PASS | `cf-typegen` + `client`, `sw`, `worker`, `node`, and `e2e` tsconfigs all exit `0` |
| `npm run lint` | PASS | `0` errors, `0` warnings (ESLint `strictTypeChecked` incl. `tests/e2e` & `tests/bench`) |
| `npm run db:pragmas:check` | PASS | `filesScanned: 2, filesAffected: 0` |
| `npm test` | PASS | **63/63 test files, 261/261 tests** (62/62 passed in full run; `release-scripts.test.ts` passed `6/6` immediately after adding missing `schemaVersion: 1` test fixture field); includes **all 14 synced tables** `EXPLAIN QUERY PLAN` check |
| `npm run bench:perf` | PASS | `4/4` Tinybench benchmarks passed (`0.17 ms`–`14.42 ms` mean, `< 50 ms` target) |
| `npm run build` | PASS | Worker `555.46 kB` (`126.42 kB` gzip); client precache `17 entries (1522.96 KiB)` |
| `npm run audit:release` | PASS | `"status": "ok"`, `"errors": []` |
| `npx wrangler deploy --dry-run` | PASS | `542.45 KiB` / `122.83 KiB` gzip upload; `env.DB` + `env.ASSETS` |
| `js-yaml` validation | PASS | `ci.yml`, `codeql.yml`, `deploy.yml`, `dependabot.yml` all exit `0` |
| `git check-ignore` + secret/eval scans | PASS | `playwright-report/`, `test-results/`, `.env`, `.dev.vars`, `.wrangler`, `dist`, `.agent`, `.agents`, `prompt.md` ignored; `DEV_VARS_EXISTS=False`; `FILES_SCANNED=349 SECRET_HITS=0`; `SRC_EVAL_HITS=0` |
| `code-review` (Standards + Spec vs `aa6fc13`) | PASS | Both HIGH `MockFinPulseApi` bugs (exact-boundary pull + Drive `schemaVersion`), MEDIUM test races, CSP reload persistence, strict `context.route` scoping, and spec coverage gaps resolved and verified |

### 4. PRD Requirement-to-Phase Traceability Sign-Off (`implementation_plan.md` §4)

All PRD sections are implemented and covered by automated unit/UI/Worker tests plus authored Playwright E2E specs: §2.1–§2.3 (P0, P2, P4, P13), Modules 1–15 (P1–P12), Formulas 1–6 (P1, P3, P5–P13), Journeys 1–6 (`J1`: P5/P13, `J2`: P6/P13, `J3`: P7/P13, `J4`: P8/P13, `J5`: P7/P13, `J6`: P4/P13), and §6–§7 (P0, P2, P6, P9, P10, P13).

### 5. Remaining Manual Go-Live & Disaster-Recovery Steps (Pending User Execution — NOT Marked Done)

Follow **`docs/operations-runbook.md`** step by step:
- [ ] Push `main` to public GitHub repo and confirm first-green `verify`, `e2e` (Playwright), and `CodeQL` runs.
- [ ] Enable Secret Scanning + Push Protection, Dependabot alerts/security updates, `production` Environment, GitHub Secrets/Variables (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_D1_DATABASE_ID`, `VITE_GOOGLE_CLIENT_ID`, `CLOUDFLARE_D1_DATABASE_NAME`, `PRODUCTION_URL`), and Branch Protection on `main`.
- [ ] Provision Cloudflare D1 (`finpulse-prod`, `--location apac`) and upload all 5 Worker secrets via `wrangler secret put`.
- [ ] Configure Google Cloud Console OAuth consent (**"In Production"** unverified, confirm `drive.file` non-sensitive badge, Authorized JS origins + `/api/drive/oauth/callback` redirect URI).
- [ ] Execute first `deploy.yml` (`workflow_dispatch`), verify green smoke checks, then enable `CLOUDFLARE_DEPLOY_ENABLED=true`.
- [ ] Run DevTools **Lighthouse** audit (Mobile & Desktop) and verify real Chromium IndexedDB `< 50ms` + offline cold-launch `< 1.5s` + Cloudflare dashboard Worker CPU `< 10ms`.
- [ ] Install live PWA on **Android Chrome** and **Windows Edge/Chrome**; verify airplane-mode offline usage and live SW `Update available` auto-update toast across a minor deploy bump.
- [ ] Execute & sign off **Layer 1** (fresh-profile cloud restore), **Layer 1b** (D1 Time Travel `info` awareness), **Layer 2** (real encrypted Drive backup/restore), **Layer 3** (JSON Merge/Replace + Windows Excel Bengali CSV check), and **Forgotten-PIN** online recovery drill with exact paisa parity.

### 6. Known Limitations / Verification Gaps (Non-Blocking)
- Real browser IndexedDB latency, offline cold-launch `< 1.5s`, Lighthouse score, live Google OAuth popup/redirect, and actual Playwright browser execution are intentionally unexecuted locally under the strict no-browser policy; GitHub Actions runs Playwright E2E and the user runs live production/DR checks per `docs/operations-runbook.md`.
- `tests/bench/perf-5000.bench.ts` measures Node `fake-indexeddb` rather than Chromium IndexedDB, and uses Vitest module-runner getters for `computeFullAccountingState`.
- Tracked `wrangler.jsonc` intentionally retains the zeroed placeholder D1 UUID; `scripts/configure-deploy-d1.ts` injects the real ID strictly inside the ephemeral deploy runner artifact (`dist/finpulse/wrangler.json`).
