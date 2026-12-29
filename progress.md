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
