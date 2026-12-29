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
