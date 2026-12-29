# FinPulse — Production Architecture & Phased Implementation Plan

**Source Specification:** [finpulse-prd-v1-1.md](file:///g:/programming/FinPulse/finpulse-prd-v1-1.md) (PRD v1.1)  
**Target Release:** Version 1.0 (Personal Production Release — Single Power User)  
**Target Platforms:** Android (Installable PWA) & Windows Desktop (Installable PWA)  
**Operating Cost Target:** Strictly **\$0.00 / month** permanent free tier (no paid plans, no auto-pausing databases requiring manual wake, no app-store developer accounts)  
**Document Date:** December 29, 2026  
**Local Baseline Toolchain (Verified):** Node.js `v24.21.0`, npm `11.19.0`, pnpm `12.29.0`, Git `2.55.0.windows.5`

> **Document Scope & Zero-Hardcoding Convention:** This plan is strictly architectural and behavioral. It deliberately avoids prescribing rigid folder trees, exact filenames, function names, migration files, or boilerplate source code. When each phase is executed in a dedicated session, the implementing engineer will inspect the evolving codebase, verify current library APIs, and organize code cleanly to match existing conventions while honoring every contract and guardrail defined below.

---

## Confirmed Architectural & Product Decisions Log

| # | Decision Area | Confirmed Choice |
| :--- | :--- | :--- |
| 1 | Primary \$0.00 Stack | Cloudflare Workers (Static Assets) + D1 + Hono + Drizzle ORM + Zod + `jose` + Vite + React 19 + Tailwind CSS v4 + Dexie.js v4 + `vite-plugin-pwa` (`injectManifest`) + Chart.js (`react-chartjs-2`) |
| 2 | Repo Layout & CI Strategy | Single unified package + **Public GitHub repository** (unlimited Actions minutes, full PR Playwright E2E, free CodeQL/Dependabot/branch protection, strict public-repo secret hygiene) |
| 3 | Smart Reminders Delivery | **In-app banners only** (zero push infrastructure, zero Durable Objects, zero Cron Triggers, works 100% offline on app open) |
| 4 | Google Drive Backup | `drive.file` scope (visible `FinPulse Backups` folder) + server-stored encrypted refresh token (1-tap silent backup) + Google Identity Services `initCodeClient` with `ux_mode: 'popup'` (redirect fallback if blocked) |
| 5 | Currency & Timezone | Default **Western grouping** (`৳125,000`) with Settings toggle for **Lakh/Crore** (`৳1,25,000`), hide `.00` on whole Taka, manual `৳` prefix (not `Intl.NumberFormat` `currency: 'BDT'`), fixed default timezone `Asia/Dhaka` (UTC+6) for month boundaries |
| 6 | Savings → Investment Rule | Resolve PRD L77 vs L92 by separating **Liquid Savings**, **Investments**, and **Total Wealth** so `Opening + Σ NetSavings` never drifts |
| 7 | Core Accounting Edge Cases | Exclude `Balance Adjustment` from Income/Expense/Limits; Spending Limit tracks On-Budget expenses only; unset-month overspend expires unless reviewed & excess beyond `BaseLimit` does not double-spill; `Auto-Deduct` reserves pre-due-date, clamps days 29–31, Quarterly/Yearly reserve in due month only, overdue prior-month bills flag in Review; negative `Safe to Spend` displays in red; Net Worth debt toggle = `+ Receivables - Payables`; Receivable repaid to Off-Budget Savings stays excluded from `NetLendingOutflow` & default excluded from `NetSavings_M` (with PRD L157 toggle); Payable repaid from Off-Budget Savings counts as Savings withdrawal; `Runway` averages last 3 completed months (fallback to available completed months; `—` if 0) |
| 8 | Streaks, Sinking Funds & Reallocation | Separate closed-month streaks (Within Spending Limit / Met Savings Target), skipping months with no goal set; allow Sinking Fund allocations > Liquid Savings with over-allocation warning + `Unallocated Savings` line; single-month Category Budget Reallocation (resets next month) |
| 9 | Logging, Splits & Micro-Leakage | Micro-Leakage (default `৳50`, configurable) evaluated on **`Want` items by split line** (toggle for all expenses); quick-add default tag `Essential`; Sub-Category required on transactions (auto-creating `"General"` sub-category if parent has none); safe expression parser (zero `eval`/`new Function`) |
| 10 | Security, Backup, Fees & Tuition | LWW (`updatedAt`) for JSON Merge; zero-knowledge `PBKDF2 + AES-GCM-256` backup passphrase (no recovery backdoor); CSV UTF-8 BOM + formula-injection neutralization; casual salted-PBKDF2 local PIN lock recoverable via online Google re-auth without wiping unsynced data; persistent Privacy Mask covering chart axes/tooltips/title; transfer fee defaults to Source wallet (editable) with cascade edit/soft-delete; editing/deleting linked tuition `Income` dynamically recomputes `PAID`/`PARTIAL`/`UNPAID` |

---

## 1. System Architecture & Technology Stack Blueprint

### 1.1 Verified \$0.00 Technology Stack

| Layer | Chosen Technology | Role & Justification | Cost |
| :--- | :--- | :--- | :--- |
| **Edge Runtime & Static Hosting** | Cloudflare Workers with Static Assets + `@cloudflare/vite-plugin` | Serves both the compiled PWA assets and the REST API from a **single same-origin domain** (eliminates CORS friction, enables `HttpOnly; SameSite=Lax` session cookies, zero cold-start pause, no credit card required). | \$0.00/mo |
| **Cloud Database** | Cloudflare D1 (SQLite at the edge) | Relational SQLite with foreign keys, indexed queries, **7-day Time Travel (PITR)**, no inactivity pausing, and generous free daily quotas. | \$0.00/mo |
| **API Framework** | Hono | Lightweight, Web-Standards-native router tuned for Cloudflare Workers (`10 ms` CPU budget); clean middleware composition and Zod validation integration. | \$0.00/mo (OSS) |
| **ORM & Schema Migrations** | Drizzle ORM + `drizzle-kit` | Type-safe SQLite query builder with tiny runtime bundle overhead and deterministic SQL migrations compatible with Wrangler D1 execution (with PRAGMA rewrite guard — see §1.4). | \$0.00/mo (OSS) |
| **Runtime Validation** | Zod | Shared request/response, backup-envelope, sync-payload, and form validation schemas between browser and Worker. | \$0.00/mo (OSS) |
| **JWT & Crypto** | `jose` + Web Crypto API | Standards-compliant JWT signing/verification, Google ID token verification via JWKS, `PBKDF2`, `AES-GCM-256`, and `SHA-256` running identically in browsers and `workerd` with zero native deps. | \$0.00/mo (OSS) |
| **Frontend Framework & Build** | Vite + React 19 + TypeScript (strict) | Fast HMR, modern ES module bundling, strong strict typing for accounting invariants, seamless integration with `@cloudflare/vite-plugin`. | \$0.00/mo (OSS) |
| **Styling System** | Tailwind CSS v4 | Utility-first responsive mobile/desktop bento layout, semantic light/dark design tokens, crisp `tabular-nums`, zero runtime CSS-in-JS cost. | \$0.00/mo (OSS) |
| **Local Offline Database** | Dexie.js v4 (IndexedDB) + `useLiveQuery` | Reactive, indexed local relational store giving sub-50ms reads/writes/searches offline and instant React re-renders with zero network dependency. | \$0.00/mo (OSS) |
| **PWA & Service Worker** | `vite-plugin-pwa` (`injectManifest` + Workbox) | Explicit control over precaching, navigation fallback denylist (`/api/*`), SW update lifecycle, and clean future extensibility without fighting opaque generated workers. | \$0.00/mo (OSS) |
| **Offline Charting** | Chart.js + `react-chartjs-2` | Lightweight (~40–55 KB min+gzip vs ~123–173 KB for Recharts), fast canvas rendering, full React 19 compatibility, 100% offline, supports drill-downs, reference lines, and Privacy Mask formatting. | \$0.00/mo (OSS) |
| **Identity & Secondary Backup** | Google Identity Services + Google Drive API (`drive.file`) | Single-user OAuth login restricted to one allowlisted email, plus non-sensitive `drive.file` snapshot storage in a visible `FinPulse Backups` folder in the user's own Drive. | \$0.00/mo |
| **CI/CD, Security & Quality** | GitHub Actions (Public Repo) + Vitest + Playwright + CodeQL + Dependabot | Unlimited standard Linux runner minutes on Public repos, full PR E2E + unit/D1 integration testing, free SAST/dependency/secret scanning, and branch protection. | \$0.00/mo |

**Evaluated & Disqualified / Runner-Up Alternatives:**
- **Supabase Free — Disqualified:** Pauses after 7 days of inactivity, requires manual dashboard reactivation, no automated backups on Free.
- **Turso Free — Disqualified:** Archived after 10 days of inactivity.
- **PowerSync Free — Disqualified:** Deactivated after 1 week of inactivity.
- **Vercel Hobby + Neon Postgres Free — Viable Runner-Up:** Neon offers permanent free tier (1 GB/project, auto-wake after 5-min scale-to-zero, never auto-expires), kept as documented fallback if Cloudflare limits ever changed.
- **Cloudflare Durable Objects / Cron Triggers / Web Push — Deliberately Omitted:** Not required under the confirmed Option C (in-app reminder banners only), removing moving parts, VAPID key management, and `userVisibleOnly` UX compromises while staying strictly simpler and lighter.

### 1.2 Free-Tier Headroom Analysis (Verified December 2026)

All limits below were verified directly against official Cloudflare, Google, and GitHub documentation. Exceeding Cloudflare daily free limits **hard-stops with an error until 00:00 UTC** rather than incurring surprise charges.

| Service / Metric | Verified Free-Tier Limit | Projected Single-User Usage (Heavy Day) | Headroom / Margin |
| :--- | :--- | :--- | :--- |
| **Workers Requests** | 100,000 / day (Error 1027 at cap; resets 00:00 UTC) | ~50–300 API calls / day | **> 300× headroom** |
| **Workers CPU Time** | 10 ms / HTTP request | ~1–4 ms per sync/auth call (batching + lean Hono) | **2.5×–10× headroom** (monitored in Phase 0/13) |
| **Workers Memory & Bundle** | 128 MB RAM; 64 MiB uncompressed bundle | Tiny API-only Worker bundle (< 1–2 MiB) | **> 30× headroom** |
| **Workers Subrequests** | 50 external / invocation (`1,000` internal) | 0–3 external fetches (Google JWKS/OAuth/Drive) | **> 16× headroom** |
| **Workers Static Assets** | 20,000 files/version; 25 MiB/file | ~15–40 hashed build assets (< 2 MiB total) | **> 500× headroom** |
| **D1 Row Reads** | 5,000,000 / day (rows *scanned*, resets 00:00 UTC) | ~200–5,000 / day via indexed `syncSeq` cursor | **> 1,000× headroom** |
| **D1 Row Writes** | 100,000 / day (resets 00:00 UTC) | ~20–200 / day (incl. full batch pushes) | **> 500× headroom** |
| **D1 Storage & DB Count** | 5 GB total (500 MB / DB); 10 DBs | ~5–50 MB over 10+ years of personal records | **> 10×–100× headroom** |
| **D1 Queries / Invocation** | 1,000 queries/invocation (`db.batch()` = **1 query**) | 1–5 batched calls per sync push | **> 200× headroom** |
| **D1 Per-Statement Caps** | 100 KB SQL; 100 bound params; 2 MB row/BLOB; 30s duration; 50 MB result | Chunked statements well under caps | Safe by construction |
| **D1 Time Travel (PITR)** | 7 days (10 restores / 10 min per DB) | Recovery safety net alongside Layers 1–3 | Built-in \$0.00 |
| **D1 / Worker Inactivity** | **None** — never pauses or archives | 24/7 immediate wake | Permanent |
| **Google OAuth Refresh Tokens** | 100 live tokens / Google Account / OAuth client ID | 1–3 active server tokens (reused/rotated safely) | **> 30× headroom** |
| **Google Drive API (`drive.file`)** | Non-sensitive scope; personal 15 GB Drive quota; "In Production" unverified = 100 lifetime unique users | ~1–10 MB per JSON snapshot (pruned/retained cleanly) | **> 1,500× headroom** |
| **GitHub Actions (Public Repo)** | **Unlimited** minutes on standard Linux runners | Full PR + `main` CI incl. Playwright E2E | **Unlimited (\$0.00)** |
| **GitHub Security (Public Repo)** | Free CodeQL, Dependabot alerts/updates, secret scanning, branch protection | Active on every push/PR | **\$0.00 permanent** |

### 1.3 High-Level Architecture

FinPulse operates as a **local-first, single-origin full-stack PWA**: every user interaction reads from and writes to the browser's local IndexedDB store (Dexie.js) with zero network blocking. The Cloudflare Worker serves both the precached app shell assets and the private `/api/*` endpoints backed by D1.

```mermaid
flowchart TB
    subgraph Device["User Device (Android Chrome / Windows Edge & Chrome)"]
        UI["React 19 UI + Tailwind v4 + Chart.js"]
        Engine["Pure Accounting & Calculation Engine (Integer Paisa)"]
        Reminders["In-App Smart Reminder Evaluator (Offline)"]
        Sync["Sync Coordinator (Outbox, LWW, Backoff, Cursor)"]
        LocalDB[("Dexie.js v4 (IndexedDB)")]
        SW["Custom Service Worker (vite-plugin-pwa injectManifest)"]
        Crypto["Web Crypto (PBKDF2 / AES-GCM-256 / SHA-256)"]
    end

    subgraph Edge["Cloudflare Edge ($0.00 / mo, Same-Origin)"]
        Assets["Static Assets (PWA Shell, JS/CSS/Icons)"]
        API["Hono API Worker (Fail-Closed Auth + Zod)"]
        D1[("Cloudflare D1 (SQLite + 7-Day Time Travel)")]
    end

    subgraph Google["Google Services ($0.00 / mo)"]
        OAuth["Google Identity / OAuth 2.0"]
        Drive["Google Drive API (drive.file: FinPulse Backups)"]
    end

    UI <-->|Live queries & instant writes| LocalDB
    UI --> Engine
    Engine --> LocalDB
    UI --> Reminders
    Reminders --> LocalDB
    UI --> Crypto
    SW -->|Precached shell, offline navigation| UI
    Sync <-->|Dirty records & pull delta| LocalDB
    SW -.->|Bypasses /api/* fallback| API
    Assets -->|Online updates & initial install| SW
    Sync <-->|HTTPS + HttpOnly Session Cookie| API
    API <-->|Indexed syncSeq & FK-safe batches| D1
    UI -->|ID token / popup auth code| OAuth
    API -->|Verify JWKS & exchange code| OAuth
    API <-->|Encrypted refresh token -> 1-tap snapshot| Drive
```

**Online vs. Offline Runtime Lifecycle:**
- **Offline:** The Service Worker serves the complete app shell from precache (`< 1.5s` launch). All CRUD, splits, transfers, search, charts, CSV/JSON export, PIN lock, Privacy Mask, and in-app reminders run directly against Dexie.js. Mutations record pending sync state, surfacing `Offline • X pending` in the top bar. If the session cookie expires while offline, the app **never locks out** local access.
- **Transition to Online:** Reconnect, app visibility return, launch, debounced post-write, or manual **"Sync Now"** triggers a push-then-pull cycle over HTTPS. Unexpired session cookies authenticate silently; if expired, sync pauses cleanly and shows a re-authentication prompt while keeping local data intact.
- **Backup Isolation:** Manual JSON/CSV exports work 100% offline. Google Drive snapshots require internet and route through the Worker so the encrypted Drive refresh token never lives in browser storage.

### 1.4 Known Platform & Library Integration Caveats (Verified)

1. **`@cloudflare/vite-plugin` + `vite-plugin-pwa` Isolation:** `@cloudflare/vite-plugin` uses Vite's Environment API (`workerd` server environment + browser client environment). `vite-plugin-pwa` must be scoped strictly to the client build context so SW compilation never leaks into the Worker bundle. Use `strategies: 'injectManifest'` with `navigateFallbackDenylist: [/^\/api\//]`, `cleanupOutdatedCaches()`, `skipWaiting()`, `clientsClaim()`, and a `vite:preloadError` reload guard (guarded against infinite offline reload loops when a tab spans a deploy).
2. **Edge Cache Headers for PWA Freshness:** Configure static-asset response headers so the service worker script and web manifest are **never aggressively cached** (always revalidated) so installed Android/Windows PWAs pick up updates reliably.
3. **`drizzle-kit` D1 PRAGMA Compatibility:** `drizzle-kit` emits `PRAGMA foreign_keys = OFF;` on SQLite table rebuilds, which fails on D1 inside implicit transactions. Establish an automated post-generation check/rewrite to `PRAGMA defer_foreign_keys = ON;` before applying migrations via Wrangler. Note: `defer_foreign_keys` does **not** suppress `ON DELETE CASCADE`, so prefer soft deletes (`deletedAt`) everywhere.
4. **D1 `db.batch()` Statement Sizing:** Official docs confirm `db.batch()` counts as 1 query against the 1,000-query/invocation Free limit and cite a 2,000-statement example, without specifying a hard ceiling. Benchmark exact local/remote behavior in Phase 0 and chunk conservatively (e.g., 50–100 statements per batch) within the 100 KB SQL and 100 bound-param per-statement caps.
5. **BDT `Intl.NumberFormat` Formatting Defect:** Empirical testing on Node.js `v24.21.0` confirmed `currency: 'BDT'` outputs `BDT 1,234,567.5` (`en-IN`), `১২,৩৪,৫৬৭.৫৳` (`bn-BD`), or suffix `৳` dropping trailing zeros (`bn-BD-u-nu-latn`). Always format raw numbers using `en-US` (Western) or `en-IN` (Lakh/Crore) with `minimumFractionDigits` set to `0` when `paisa % 100 === 0` else `2`, then manually prepend `৳` (with `-` placed before the symbol: `-৳1,234`).
6. **Cloudflare Vitest Plugin & Node 24 Alignment:** Verify the active Cloudflare Vitest integration package (`@cloudflare/vitest-plugin` vs legacy `@cloudflare/vitest-pool-workers`) and strict Vitest peer dependencies at Phase 0 scaffold time, aligning Worker compatibility flags with Node 24 if required.
7. **Popup Auth & COOP Header:** Using Google Identity Services `initCodeClient` with `ux_mode: 'popup'` avoids ejecting installed Android/Windows PWAs into an external browser tab. Do **not** set `Cross-Origin-Opener-Policy: same-origin` on HTML responses, as it breaks popup `postMessage` communication (leave unset or use `same-origin-allow-popups`).
8. **Public Repository Secret Hygiene:** Because the GitHub repository is **public**, zero personal emails, OAuth Client IDs/Secrets, session signing keys, token encryption keys, or D1 database IDs with sensitive metadata may be hardcoded in source code or committed config templates. Inject `ALLOWED_EMAIL` and all secrets exclusively through Worker environment secrets / GitHub Actions secrets / ignored local env files.

---

## 2. Core Engineering & Domain Design (Conceptual)

### 2.1 Conceptual Data Model & Relationships

All monetary amounts across local Dexie and cloud D1 are stored as **exact signed integer minor units (`paisa`)**, where `1 BDT = 100 paisa` (e.g., `৳125.50 → 12550`). All arithmetic runs strictly in integer paisa inside JavaScript safe integers (`±9.0 × 10^15` paisa = `±৳90 trillion`), completely eliminating floating-point drift. Percentages and ratios are derived only at presentation time.

Every synced domain entity carries a uniform **Sync Metadata Envelope**:
- `id`: Client-generated globally unique ID (UUID v4 or sortable ULID — zero server round-trips, zero cross-device ID collisions).
- `createdAt`: ISO-8601 UTC timestamp of creation.
- `updatedAt`: ISO-8601 UTC timestamp of last mutation (authoritative clock for LWW conflict comparison).
- `deletedAt`: Nullable ISO-8601 UTC tombstone timestamp (`null` = active; non-null = soft-deleted / Recycle Bin candidate; purged after 30 days).
- `deviceId`: Originating client instance identifier (deterministic LWW tie-breaker when `updatedAt` matches).
- `syncSeq` *(cloud-authoritative, cached locally as cursor)*: Server-assigned monotonically increasing integer updated on every accepted write, strictly indexed for O(Δ) pull queries.

```mermaid
erDiagram
    CATEGORIES ||--o{ CATEGORIES : "parent -> sub"
    WALLETS ||--o{ TRANSACTIONS : "source wallet"
    WALLETS ||--o{ TRANSACTIONS : "target wallet (transfers)"
    CATEGORIES ||--o{ TRANSACTIONS : "sub-category"
    TRANSACTIONS ||--o{ TRANSACTION_SPLITS : "atomic receipt lines"
    CATEGORIES ||--o{ TRANSACTION_SPLITS : "line sub-category"
    TRANSACTIONS ||--o| TRANSACTIONS : "linked transfer fee"
    RECURRING_RULES ||--o{ RECURRING_OCCURRENCES : "cycleKey dedup"
    RECURRING_OCCURRENCES ||--o| TRANSACTIONS : "materialized entry"
    CATEGORIES ||--o{ RECURRING_RULES : "sub-category"
    WALLETS ||--o{ RECURRING_RULES : "default wallet"
    TUITION_STUDENTS ||--o{ TRANSACTIONS : "linked tuition income"
    WALLETS ||--o{ TUITION_STUDENTS : "default receiving wallet"
    CONTACTS ||--o{ DEBT_ENTRIES : "receivable / payable events"
    DEBT_ENTRIES ||--o| TRANSACTIONS : "optional wallet movement"
    WALLETS ||--o{ DEBT_ENTRIES : "wallet used / destination"
    MONTHLY_GOALS ||--o{ CATEGORY_REALLOCATIONS : "single-month cap shifts"
    CATEGORIES ||--o{ CATEGORY_REALLOCATIONS : "from / to sub-category"
    SAVINGS_GOALS ||--o{ SAVINGS_GOAL_HISTORY : "optional tracking"
    QUICK_TEMPLATES }o--|| CATEGORIES : "sub-category"
    QUICK_TEMPLATES }o--|| WALLETS : "wallet"
```

**Core Entity Catalog & Constraints (No Hardcoded SQL):**

1. **App Preferences & Settings** *(singleton synced record + device-local-only subset)*:
   - *Synced:* Currency symbol (`৳`), grouping mode (`western` / `lakh_crore`), hide `.00` toggle, timezone (`Asia/Dhaka`), default preset amount chips, Micro-Leakage threshold (`5000` paisa = `৳50`) and mode (`want_only` / `all`), toggle to show All-Time Savings on Home, PRD L157 toggle (include direct loan repayments to Off-Budget Savings in `NetSavings_M`, default `false`), in-app reminder schedules (daily check-in time, upcoming bill days, tuition reminder toggle, weekly backup nudge), theme preference.
   - *Device-local only (never synced):* `deviceId`, last pulled `syncSeq` cursor, PIN lock enabled/timeout/salted-PBKDF2 hash, Privacy Mask persisted boolean, cached Google user profile & offline auth-state marker, dismissed month-start review flag per `(month, device)` or synced (synced preferred so dismissing on phone dismisses on desktop).
2. **Categories** *(2-level hierarchy enforced by invariant)*:
   - Parent (`parentId = null`) holds `role` (`expense` | `income` | `savings_investment`).
   - Sub-Category (`parentId != null`) inherits parent role, carries optional default monthly cap (integer paisa), `pinToHome` flag, icon/emoji, color token, sort order, `isArchived` flag.
   - Constraint: maximum depth = 2. Deleting a category with historical references sets `isArchived = true` instead of deleting; transactions must always reference a Sub-Category (auto-creating a `"General"` sub-category if a parent has none).
3. **Wallets**:
   - Name (supports Bengali UTF-8, e.g., `মানিব্যাগ`), icon/color, sort order, `isOnBudget` (`true` = Spendable, `false` = Off-Budget), `containerType` (`spending` | `savings` | `investment` — enforces A6 clean separation between On-Budget, Off-Budget Liquid Savings, and Off-Budget Investments), `isDefault` (exactly one recommended active default), `openingBalancePaisa` (signed integer; supports initial pre-app cash & savings without distorting Month 1 income/savings rate), `openingEffectiveDate` (ISO local date anchored before/at Month 1), `isArchived`.
4. **Transactions** *(unified immutable-friendly ledger header)*:
   - `kind`: `expense` | `income` | `transfer` | `balance_adjustment`.
   - `date` (local `YYYY-MM-DD` evaluated in user's configured timezone — determines month bucket unambiguously), `occurredAt` (UTC timestamp for intra-day ordering).
   - `totalAmountPaisa` (always non-negative for `expense`/`income`/`transfer`; signed delta for `balance_adjustment`).
   - `walletId` (source/primary wallet), `targetWalletId` (required for `transfer`, null otherwise), `linkedParentTransactionId` (connects a transfer fee `expense` to its parent `transfer` for cascade edit/soft-delete), `subCategoryId` (required for non-split `expense`/`income`, null for `transfer`/`balance_adjustment`/split header where lines own categories).
   - `isSplit` boolean, `necessity` (`essential` | `want`, default `essential`), `tags` (normalized array of lowercase `#tag` strings without leading `#`), `note`, `tuitionStudentId` (nullable FK for dynamic tuition status link), `recurringRuleId` & `recurringCycleKey` (nullable FK metadata for materialized bills), `sourceDebtEntryId` (nullable FK linking wallet-moving loan/repayment events to debt ledger).
5. **Transaction Splits** *(child lines for atomic split receipts)*:
   - `transactionId`, `subCategoryId`, `amountPaisa` (`> 0`), `necessity` (`essential` | `want`), `tags`, `note`.
   - **Hard Invariant:** For any transaction with `isSplit = true`, `Σ(split.amountPaisa) == transaction.totalAmountPaisa` and at least 2 lines exist (if reduced to 1 line, collapse back to non-split cleanly).
6. **Quick Templates**:
   - Title, `kind` (`expense`/`income`), `amountPaisa`, `subCategoryId`, `walletId`, `necessity`, `tags`, `note`, sort order.
7. **Recurring Rules & Recurring Occurrences**:
   - Rule: title, estimated `amountPaisa`, `subCategoryId`, `defaultWalletId`, `frequency` (`weekly` | `monthly` | `quarterly` | `yearly`), `dueDay` (1–31, clamped to month-end on short months), `anchorDate` (defines week/quarter/year cadence), `mode` (`reserve_manual` | `auto_deduct`), `isPaused`, `necessity`, `tags`.
   - Occurrence: `ruleId`, `cycleKey` (uniqueness constraint `(ruleId, cycleKey)` prevents duplicate auto-deductions across offline devices!), `scheduledDate` (ISO `YYYY-MM-DD`, clamped), `status` (`pending` | `paid` | `skipped`), `actualAmountPaisa`, `linkedTransactionId`.
8. **Tuition Students**:
   - Name, `monthlyFeePaisa`, `expectedSalaryDay` (1–31, clamped), `defaultWalletId`, `isArchived`, `archivedFromMonth` (nullable `YYYY-MM` so archiving hides from future boards while preserving historical months!).
9. **Contacts & Debt Entries (Receivables & Payables)**:
   - Contact: name, `direction` (`receivable` = owes user | `payable` = user owes — or single contact supporting separate directional ledgers; keeping explicit `direction` prevents sign confusion and keeps Settled Archive clean), optional `dueDate`, notes, `isArchived`.
   - Debt Entry: `contactId`, `eventType` (`new_with_wallet` | `old_existing_due` | `repayment`), `amountPaisa` (`> 0`), `date`, `walletId` (required for `new_with_wallet` & `repayment`; null for `old_existing_due`), `linkedTransactionId` (cashflow-isolated wallet movement record or direct wallet balance effect — see §2.2), `countsTowardMonthlySavings` (nullable override mirroring PRD L157 setting at entry time or global toggle — see §2.2), `note`.
10. **Monthly Goals & Budget Controls**:
    - Keyed uniquely by `monthKey` (`YYYY-MM`, in user timezone): `baseSpendingLimitPaisa` (nullable = unset), `savingsTargetPaisa` (nullable = unset), `neutralizationMode` (`none` | `full` | `partial` | `fresh_start`), `manualPartialNeutralizePaisa` (nullable, used when `partial`), `reviewCompletedAt` (nullable).
    - **Sub-Category Monthly Overrides / Reallocations:** Keyed by `(monthKey, fromSubCategoryId, toSubCategoryId)` with `amountPaisa > 0` — strictly scoped to that single `monthKey` so next month automatically reverts to each sub-category's base cap.
11. **Savings Goals (Sinking Funds)**:
    - Name, `targetAmountPaisa`, `allocatedAmountPaisa`, optional `targetDate` (`YYYY-MM-DD`), icon/color, sort order, `isArchived`.
12. **Server-Only Operational Tables (Never Synced to Client):**
    - **Global Sync Sequence State (`sync_state`):** Single-row counter (`id = 1`, `currentSeq` integer starting at `0`) providing a **database-wide monotonic `syncSeq`** across all synced tables. SQLite/D1 `AUTOINCREMENT` sequences are per-table and do not advance on updates or client-generated UUID inserts; incrementing this single row inside each accepted D1 `db.batch()` gives atomic cross-table ordering for negligible cost (~1 extra row write per push batch, `< 0.05%` of the 100k/day Free cap, zero contention for a single user).
    - **Drive Integration Credentials:** Single row storing encrypted Google Drive refresh token (AES-GCM-256 encrypted using a Worker secret key, never returned to client), scope metadata, `lastBackupAt`, `lastBackupFileId`, `lastBackupChecksum`.
    - **Sync Audit / Idempotency Log** *(optional lightweight safeguard)*: Tracks recent batch request IDs to ensure retried HTTP pushes never cause duplicate side effects.

**Key Database Indexes:**
- Every synced table: composite index on `(syncSeq, id)` (supports O(Δ) pull range scans **and** deterministic tie-broken snapshot pagination on D1 without full-table scans), plus index on `deletedAt` (for Trash queries & active-record filters).
- Transactions: composite indexes on `(date, deletedAt)`, `(walletId, deletedAt)`, `(subCategoryId, deletedAt)`, `(tuitionStudentId, deletedAt)`, `(linkedParentTransactionId)`, and unique partial index (where not null) on `(recurringRuleId, recurringCycleKey)`.
- Recurring Occurrences: unique constraint on `(ruleId, cycleKey)`.
- Monthly Goals: unique constraint on `monthKey`.

---

### 2.2 Accounting & Calculation Engine Contracts

The accounting engine is a **pure, deterministic, side-effect-free calculation layer** operating solely on integer paisa snapshots. Zero UI components may re-implement financial math inline; every dashboard card, chart, ledger header, and test reads from the same calculation contracts.

#### Canonical Month Boundaries & Ordering
- Every transaction and occurrence is assigned a local calendar date `YYYY-MM-DD` evaluated in the user's configured timezone (default `Asia/Dhaka`, UTC+6). `monthKey` is `YYYY-MM`.
- First historical month $M_0$ is the earliest month across all wallet `openingEffectiveDate`s and active transactions. Every subsequent month $M$ derives deterministically from $M_0 \dots M$, so **any backdated create/edit/delete automatically recomputes every downstream rollover and neutralization chain**.

#### Wallet Classification Rules (Resolves PRD L77 vs L92)
Every wallet has two orthogonal flags:
- `isOnBudget`: `true` (Spendable Home Screen) vs `false` (Hidden from Home Screen Spendable total).
- `containerType`:
  - `spending` (typical for On-Budget wallets)
  - `savings` (**Liquid Savings** — Off-Budget emergency/sinking cash)
  - `investment` (**Investments** — Off-Budget mutual funds/DPS/stocks)

*Derived Wealth Metrics (Zero Drift):*
- `LiquidSavingsBalance` = Σ current balance of active wallets where `containerType = 'savings'`.
- `InvestmentsBalance` = Σ current balance of active wallets where `containerType = 'investment'`.
- `TotalWealthSavings` = `LiquidSavingsBalance + InvestmentsBalance`.
- **Reconciliation Guarantee (Fully Symmetric Across `Savings` & `Investment`):**
  - `On-Budget → Savings`: On-Budget ↓, `LiquidSavings` ↑, `NetSavings_M` ↑ (*Into Savings*), `TotalWealthSavings` ↑.
  - `Savings → On-Budget`: On-Budget ↑, `LiquidSavings` ↓, `NetSavings_M` ↓ (*From Savings / Withdrawal*), `TotalWealthSavings` ↓.
  - `On-Budget → Investment`: On-Budget ↓, `Investments` ↑, `NetSavings_M` ↑ (*Into Investments*), `TotalWealthSavings` ↑.
  - `Investment → On-Budget` *(e.g., DPS/FDR maturity or liquidation)*: On-Budget ↑, `Investments` ↓, `NetSavings_M` ↓ (*From Investments / Withdrawal*), `TotalWealthSavings` ↓.
  - `Savings ↔ Investment`: On-Budget unchanged, `LiquidSavings` and `Investments` shift inversely, `NetSavings_M` unchanged, **`TotalWealthSavings` unchanged** (zero contradiction, zero phantom loss!).
  - `On-Budget → On-Budget`: Wallet A ↓, Wallet B ↑, On-Budget unchanged, `NetSavings_M` unchanged.
  - `Direct Off-Budget Income` *(e.g., bank profit, dividend, or tuition paid straight into Savings/Investment)*: On-Budget unchanged, `OffBudgetIncome_M` ↑ (included in `TotalIncome_M`), `SavedThisMonth_M` ↑ (included in `NetSavings_M`), target wealth container ↑, `TotalWealthSavings` ↑.
  - `General Expense vs. Off-Budget Charges`: General `Expense` logging targets On-Budget wallets (users transfer `Off-Budget → On-Budget` before spending savings). Only linked transfer fees or investment charges may deduct directly from an Off-Budget wallet; those reduce that Off-Budget wallet, `WithdrawnThisMonth_M`, and `TotalWealthSavings` **without** inflating `OnBudgetExpense_M` or On-Budget Spending Limit.
  - `Transfer Fee`: Always recorded as a linked `expense` under a Fees/Charges sub-category, deducted from the fee-paying wallet (default: Source wallet, editable). If the fee-paying wallet is On-Budget, it counts in `OnBudgetExpense_M` and Spending Limit. If Off-Budget, it follows the Off-Budget charge rule above.
  - `Off-Budget Balance Adjustments`: Signed reconciliation deltas on Savings/Investment wallets (e.g., market-value adjustment) update that container and `TotalWealthSavings` directly without affecting `TotalIncome_M`, `OnBudgetExpense_M`, or `NetSavings_M`.

#### Formula 1 — On-Budget Balance & Rollover (Month $M$)
```text
OpeningRollover_M =
    (for M == M_0): Σ openingBalancePaisa of On-Budget wallets effective <= M_0
    (for M >  M_0): ClosingOnBudgetBalance_{M-1}
  + Σ openingBalancePaisa of any On-Budget wallet introduced in month M

OnBudgetBalance_M =
    OpeningRollover_M
  + OnBudgetIncome_M                 (kind = 'income' into On-Budget wallets only)
  - OnBudgetExpense_M                (kind = 'expense' from On-Budget wallets only,
                                      incl. On-Budget transfer fees)
  - NetTransfersToOffBudget_M        (On→Off transfers minus Off→On transfers)
  - NetLendingOutflow_M              (On-Budget receivable loans given
                                      - On-Budget receivable repayments received
                                      - On-Budget payable borrowings received
                                      + On-Budget payable repayments paid)
  + OnBudgetBalanceAdjustments_M     (signed On-Budget reconciliation deltas)

TotalIncome_M = OnBudgetIncome_M + OffBudgetIncome_M
```
- **Cashflow Isolation:** `TotalIncome_M`, `OnBudgetIncome_M`, and `OnBudgetExpense_M` strictly exclude `OpeningRollover_M`, internal transfers, lending/repayments/borrowings, and `BalanceAdjustments`.
- **Income Metric Scope:** Hero Breakdown displays `OnBudgetIncome_M` (with a footnote when `OffBudgetIncome_M > 0`, e.g., *"+ ৳X earned directly into Savings/Investments"*). Analytics KPI `Total Income`, Tuition `PAID`/`PARTIAL`/`UNPAID` status, and `SavingsRate_M` denominator all use **`TotalIncome_M`**, so earning profit/dividends/tuition straight into an Off-Budget wallet never falls into an accounting blind spot.
- **Single-Wallet Balance:** Derived deterministically from `openingBalancePaisa` + all active ledger impacts on that wallet up to month-end (or selected date) — zero cached drifting balance columns!

#### Total Net Worth (Wallets Tab — Fixes PRD L67)
```text
BaseNetWorth     = OnBudgetTotal + OffBudgetTotal  (= OnBudgetTotal + LiquidSavings + Investments)
NetWorthWithDebt = BaseNetWorth + TotalReceivablesOutstanding - TotalPayablesOutstanding
```
- Toggle switches between `BaseNetWorth` and `NetWorthWithDebt` (showing exact `+ Receivables` and `- Payables` breakdown).

#### Formula 2 — Safe to Spend (Month $M$)
```text
SafeToSpend_M = OnBudgetBalance_M - Σ UnpaidReservedFixedBills_M
```
- **Unpaid Reserved Fixed Bills include:** Every active, non-skipped recurring occurrence scheduled **in month $M$** whose `status == 'pending'` — for **both** `reserve_manual` AND `auto_deduct` rules (until paid/auto-deducted or skipped).
- **Frequency Scoping:** `Weekly` generates 4–5 occurrences per month (cycle key e.g. `YYYY-Www` or scheduled ISO date `YYYY-MM-DD`). `Quarterly` and `Yearly` generate occurrences **only in their due month** (never reserved in non-due months). Due days 29/30/31 clamp cleanly to month-end (e.g., Feb 28 / Feb 29 on leap years).
- **Overdue Prior-Month Bills:** Do **not** reduce the new month's `SafeToSpend_M`; instead they surface in the **Month-Start Review Ritual** and **Upcoming/Overdue Banner** so current-month budgeting stays accurate.
- **Negative Display:** Never clamp `SafeToSpend_M` to zero; display negative values explicitly in red (e.g., `-৳500`).

#### Formula 3 — Effective Monthly Spending Limit & Overspend Neutralization
```text
RawOverspend_M =
    if baseSpendingLimitPaisa_M is set: max(0, OnBudgetExpense_M - EffectiveLimit_M)
    else: 0

CarriedOverspend_{M-1} =
    if month M has baseSpendingLimitPaisa_M set AND month M-1 has RawOverspend_{M-1} > 0:
        match neutralizationMode_M:
            'full'        -> RawOverspend_{M-1}
            'partial'     -> clamp(manualPartialNeutralizePaisa_M, 0, RawOverspend_{M-1})
            'fresh_start' -> 0
            'none'        -> 0   (neutralization prompt still pending)
    else: 0

EffectiveLimit_M = max(0, baseSpendingLimitPaisa_M - CarriedOverspend_{M-1})
```
- **Unset-Month Expiration Rule (Confirmed):** If month $M$ overspends and month $M+1$ has **no spending limit set**, the deficit expires at $M+1$ (does not silently jump to $M+2$ unless the user explicitly reviews/applies).
- **No Double-Spill Rule (Confirmed):** If `CarriedOverspend_{M-1} > BaseLimit_M`, `EffectiveLimit_M` floors at `0`; the excess does **not** carry a second time into $M+2$ (`RawOverspend_M` measures actual `OnBudgetExpense_M` against `EffectiveLimit_M`).
- **Status Badges on Month $M-1$:**
  - `Overspent ৳X • Neutralized in [Month M]` (when `full`, or showing partial amount when `partial`)
  - `Overspent ৳X • Unadjusted` (when `fresh_start`)
  - `Overspent ৳X • Pending Review` (when `none` and `M` has started)
- **Backdated Edit Cascade:** Editing or adding an expense in month $M-1$ dynamically recomputes `RawOverspend_{M-1}`, `CarriedOverspend_{M-1}`, `EffectiveLimit_M`, and alert badges instantaneously.

#### Formula 4 — Safe Daily Spend & Tiered Alerts
```text
D_rem = max(1, daysInMonth(M) - currentDayOfMonth(M) + 1)   // Inclusive of today
        (for past months: 1; for future months: daysInMonth(M))

SafeDailySpend_M = floor(max(0, EffectiveLimit_M - OnBudgetExpense_M) / D_rem)
```
- Tiered Alerts (when `baseSpendingLimitPaisa_M` is set):
  - `< 80%`: On Track (Emerald).
  - `80%–99.99%` (or `100%` exact): Early Warning (Amber) + Safe Daily Spend.
  - `> 100%`: **Red Alert** (Rose/Red) with exact `OnBudgetExpense_M - EffectiveLimit_M` overspend amount.

#### Formula 5 — Net Monthly Savings, Withdrawal Transparency & Savings Rate
```text
SavedThisMonth_M     = Σ transfers (On-Budget -> Savings or Investment)
                     + OffBudgetIncome_M              (direct Income into Savings/Investment)
                     + (if L157 toggle ON: receivable repayments directly into Savings/Investment)
WithdrawnThisMonth_M = Σ transfers (Savings or Investment -> On-Budget)
                     + Σ payable repayments paid directly from Savings/Investment
                     + Σ Off-Budget transfer fees / charges paid from Savings/Investment
NetSavings_M         = SavedThisMonth_M - WithdrawnThisMonth_M

SavingsRate_M =
    if TotalIncome_M > 0: (NetSavings_M / TotalIncome_M) * 100   // computed accurately, displayed rounded
    else: 0%
```
- **Wealth Sub-Line Breakdown:** Always decompose `SavedThisMonth_M` (*Into Liquid Savings*, *Into Investments*) and `WithdrawnThisMonth_M` (*From Liquid Savings*, *From Investments*) so liquidity and wealth remain distinct while keeping `NetSavings_M` 100% symmetric across both directions.
- **Wealth Conservation Identity (Zero Drift):**
  ```text
  TotalWealthSavings_M ==
      OpeningTotalWealth (all Off-Budget wallets effective <= M)
    + Σ_{k <= M} NetSavings_k
    + Σ_{k <= M} DirectOffBudgetReceivableRepayments_k   (only those excluded when L157 toggle is OFF)
    + Σ_{k <= M} OffBudgetBalanceAdjustments_k
  ```
- **Direct Loan Repayment into Off-Budget Savings/Investment (PRD L157):** Never inflates `TotalIncome_M`, never reduces `NetLendingOutflow_M` (since On-Budget cash wasn't touched), always increases the target Off-Budget container & `TotalWealthSavings`, and is **excluded from `NetSavings_M` by default** (toggleable in Settings so Savings Rate reflects true income saved).
- **Direct Payable Repayment from Off-Budget Savings/Investment:** Always decreases the source Off-Budget container & `TotalWealthSavings`, and counts as a withdrawal in `WithdrawnThisMonth_M`.
- **Withdrawal Transparency:** Always exposes `Saved`, `Withdrawn`, and `Net Savings` separately.
- **Note on Internal Wealth Transfers:** `Savings ↔ Investment` moves money internally inside `TotalWealthSavings` — never counted in `SavedThisMonth_M` or `WithdrawnThisMonth_M` so neither monthly savings nor total wealth drifts.

#### Formula 6 — Emergency Fund Runway
```text
AvgMonthlyEssentialExpense_3M = average of monthly Essential expenses across up to
                                the last 3 COMPLETED calendar months with Essential data
                                (if 1–2 completed months exist, average available;
                                 if 0 completed months or avg == 0, return null -> display "—")

RunwayMonths = LiquidSavingsBalance / AvgMonthlyEssentialExpense_3M
```
- Uses `LiquidSavingsBalance` strictly (not `InvestmentsBalance`, as investments may be illiquid; UI optionally footnotes `TotalWealthSavings` runway for clarity if Investments exist).

#### Additional Domain Contracts
- **Budget Streak Counter (Two Separate Streaks):**
  - *Within Spending Limit Streak:* Consecutive **completed** months backwards from `M_prev` where `OnBudgetExpense_m <= EffectiveLimit_m`. Months with no spending limit set are **skipped** (neither increment nor break the streak).
  - *Met Savings Target Streak:* Consecutive **completed** months backwards from `M_prev` where `NetSavings_m >= savingsTarget_m`. Months with no target set are **skipped**.
- **Sinking Funds (Savings Goals):** Sum of `allocatedAmountPaisa` across active Sinking Funds is compared strictly to `LiquidSavingsBalance` (not `InvestmentsBalance`). `UnallocatedSavings = LiquidSavingsBalance - Σ allocatedAmountPaisa`. Over-allocation (`< 0`) is **permitted with a clear amber warning banner** (never blocks saving). Monthly required contribution = `ceil(max(0, target - allocated) / max(1, remainingMonthsUntilTarget))`.
- **Split Transactions & Micro-Leakage:**
  - Receipt count (`History` / `Top 5 Biggest Expenses`) operates at **receipt level** (`transaction.totalAmountPaisa`).
  - Category Breakdown, Essential vs Want split, and **Micro-Leakage** operate at **line-item level** (`split` lines for split receipts, whole transaction for non-split).
  - Micro-Leakage default filter: `necessity == 'want'` AND `lineAmountPaisa <= microLeakageThresholdPaisa` (default `5000` paisa = `৳50`, configurable in Settings, plus toggle to include *All* expenses instead of `Want` only).
- **Category Budget Reallocation:** Effective cap for sub-category `C` in month `M` = `baseCap(C) + Σ incomingReallocations(M, C) - Σ outgoingReallocations(M, C)`. Reallocations never touch wallet balances and automatically revert to `baseCap(C)` in month `M+1`.
- **Tuition Student Status (Single Source of Truth):** For any `(studentId, monthKey)`, `received = Σ active non-deleted Income transactions matching tuitionStudentId & monthKey`.
  - `received >= monthlyFeePaisa` → `PAID`
  - `0 < received < monthlyFeePaisa` → `PARTIAL`
  - `received == 0` → `UNPAID`
  - Editing or deleting a linked `Income` in History dynamically recomputes status immediately.
- **Safe Inline Calculator Parser:** Recursive-descent / shunting-yard tokenizer supporting `+`, `-`, `*`, `/`, parentheses, decimals, and unary minus — strictly **zero `eval` / `new Function`**. Division by zero or invalid syntax yields a clean inline validation error; valid results round half-up to nearest integer paisa.

---

### 2.3 Offline-First Sync & Conflict Protocol

**Design Goals:** Zero perceived latency, zero duplicate records, safe FK ordering on cloud D1, low D1 row-read consumption (indexed `syncSeq` delta pulls), and graceful recovery from network drops, clock skew, or factory resets.

**Protocol Lifecycle:**
1. **Local Mutation (Immediate):** Every create/update/soft-delete writes inside a single Dexie transaction, updates `updatedAt` (UTC ISO), sets `deviceId`, marks the record dirty in a pending-sync tracking set (keeping exact `pendingCount` for the top-bar badge), and re-renders live queries instantly (`< 50ms`).
2. **Sync Triggers:** App launch, browser `online` event, `visibilitychange` (tab/PWA resumed), debounced post-write timer (e.g., 1.5–3s after edits), and manual **"Sync Now"** tap. Concurrent triggers coalesce behind a single-flight lock (queueing at most one trailing pass).
3. **Push Phase (Parent-Before-Child FK-Safe Batches):**
   - Collect all pending dirty records sorted in strict **topological dependency order**:
     1. App Preferences / Settings
     2. Categories (Parents before Sub-Categories)
     3. Wallets
     4. Contacts
     5. Tuition Students
     6. Savings Goals
     7. Monthly Goals
     8. Recurring Rules
     9. Transactions (non-fee parents before linked fee children)
     10. Transaction Splits
     11. Quick Templates
     12. Recurring Occurrences
     13. Debt Entries
     14. Category Reallocations
   - Chunk statements conservatively (per Phase 0 `db.batch()` benchmark, honoring D1's 100 KB SQL and 100 bound-param limits per statement).
   - Server validates every payload with Zod, checks FK integrity, applies **deterministic Last-Write-Wins**:
     - Incoming record wins if absent on server, OR `incoming.updatedAt > existing.updatedAt`, OR (`incoming.updatedAt == existing.updatedAt` AND `incoming.deviceId > existing.deviceId`).
     - **Clock-skew guard:** Server clamps future-skewed `updatedAt` beyond a small tolerance (e.g., +5 min) or flags it so one misconfigured device clock cannot permanently freeze future edits.
     - Accepted writes receive the **database-wide monotonic `syncSeq`** assigned atomically inside the D1 `db.batch()` call by incrementing the single-row `sync_state` counter as the first statement and stamping accepted conditional upserts with the counter's current value (because D1 executes each batch in a single serialized implicit SQLite transaction, concurrent writes cannot interleave and readers never observe partial batches). Rejected (stale) incoming records are echoed back in the response so the client converges immediately.
   - Client clears dirty flags **only** for confirmed records whose current local `updatedAt` matches the pushed snapshot (so edits made *during* an in-flight push are never lost!).
4. **Pull Phase (Snapshot-Bounded Indexed `(syncSeq, id)` Delta Cursor):**
   - At the start of a pull run, the server captures `snapshotSeq` (the current `sync_state` value) and queries rows matching `syncSeq > :fromSeq AND syncSeq <= :snapshotSeq` ordered by `(syncSeq, id)` **strictly via the composite index** (avoiding full-table scans on D1 Free!).
   - **Bulk-Commit Pagination Safety:** Because every row accepted inside a single push batch shares the same `syncSeq`, naive `WHERE syncSeq > :cursor LIMIT N` pagination could skip remaining rows sharing the boundary `syncSeq`. Therefore, multi-page pulls (e.g., fresh-device bootstrap or large bulk import) paginate deterministically per table using an opaque continuation token `(snapshotSeq, tableIndex, lastSeq, lastId)`.
   - Client applies pulled rows inside Dexie in FK-safe order, respecting local pending edits (never overwriting an unpushed dirty local record with an older remote record), and advances `lastSyncedSeq = snapshotSeq` atomically **only after** the final page completes cleanly through `snapshotSeq`.
5. **Soft Deletes & 30-Day Recycle Bin Propagation:**
   - Deleting sets `deletedAt = now` (never hard-deletes across sync). Tombstones replicate cleanly to all devices via the normal push/pull cycle.
   - After 30 days past `deletedAt`, eligible records purge permanently (cleaning up child splits/links safely) via an explicit maintenance pass that executes safely without breaking FK constraints (children before parents).
6. **Recurring `Auto-Deduct` Offline Safety:**
   - When a device comes online or opens past a due date, it creates the occurrence & linked transaction locally using the deterministic `(ruleId, cycleKey)` identity. On server push, the unique constraint on `(ruleId, cycleKey)` rejects duplicate materialization from a second offline device; the losing device pulls the winning occurrence/transaction and replaces/drops its duplicate cleanly — **guaranteed single charge**.
7. **Status Badge & Retry Semantics:**
   - `Synced` (Green): `pendingCount == 0`, last sync succeeded, online.
   - `Syncing...` (Blue/Neutral animated): sync pass actively running.
   - `Offline • X pending` (Amber): browser offline or unreachable network.
   - `Sync Error — Tap to Retry` (Red): server 4xx/5xx, expired session (with 1-tap re-auth), or exhausted exponential backoff retries with jitter.
8. **Fresh-Device Disaster Recovery (Journey 6):**
   - Signing in on a wiped/new device starts with `lastSyncedSeq = 0`, executes paginated pulls across all tables in parent-before-child order, atomically populates Dexie, computes balances/rollovers/analytics locally, and unlocks immediately.

---

### 2.4 Security, Privacy & 3-Layer Backup Design

1. **Public-Repo Secret Hygiene:**
   - Zero secrets, tokens, personal email addresses, OAuth client secrets, or encryption keys committed anywhere in source control.
   - Required Worker secrets configured strictly via Cloudflare dashboard / CLI secret store: allowlisted Google email, session JWT signing secret, Google OAuth Client ID & Secret, Drive token AES-GCM encryption key.
   - GitHub Actions uses repository secrets strictly for deploy/migration credentials; PR jobs run purely against local ephemeral D1/Dexie test harnesses with zero prod secrets exposed to forks.
2. **Single-User Authentication & Offline Session Resilience:**
   - Google Identity Services signs the user in; Worker verifies Google ID token signature (JWKS via `jose`), issuer, audience, expiry, `email_verified == true`, and exact case-insensitive match against the configured allowlisted email secret. Any other email receives `403 Forbidden` with zero data leaked.
   - Worker issues an `HttpOnly; Secure; SameSite=Lax` signed session cookie (same-origin Worker + Static Assets eliminates XSS token theft from `localStorage`). Every `/api/*` endpoint except login/health fails closed (`401`) without a valid cookie.
   - **Offline Survival:** Browser caches non-sensitive display identity (`email`, `displayName`, `signedInOnce = true`). When offline or when a session expires, **all local reads, writes, analytics, and exports remain 100% unlocked**. Only cloud sync and Drive snapshots pause and display an inline re-auth prompt.
3. **Local PIN Lock & Privacy Mask:**
   - *PIN Lock:* Optional 4–6 digit PIN hashed locally with random salt + `PBKDF2` (high iteration count via Web Crypto) and configurable auto-lock timeout (`Immediate` / `1 min` / `5 min` / `15 min`). Explicitly communicated in Settings as a **casual screen-privacy lock (not full-disk IndexedDB encryption)**. **Recovery:** Forgotten PIN offers online Google re-authentication verification that clears the PIN locally **without wiping any unsynced local data**.
   - *Privacy Mask (`👁️` / `P`):* Persists across reloads; replaces every monetary figure with `****` across cards, ledger rows, breakdown sheets, **Chart.js Y-axis ticks, data labels, tooltips, and browser tab/document title** (if any amount would appear).
4. **3-Layer Hybrid Backup & Recovery:**
   - **Layer 1 — Live Cloud Sync (Primary):** Automatic D1 replication + Cloudflare D1 **7-day Time Travel** PITR as server-side recovery floor.
   - **Layer 2 — Google Drive Snapshot (Secondary):**
     - Non-sensitive `drive.file` scope storing snapshots in a visible `FinPulse Backups` folder.
     - One-time authorization uses `initCodeClient` (`ux_mode: 'popup'`, avoiding standalone PWA eject; redirect fallback if browser blocks popups) to exchange an authorization code server-side for a refresh token.
     - Refresh token is encrypted at rest in D1 (`AES-GCM-256` with Worker secret key) — never sent to browser. Reused across backups without forcing repeated `prompt=consent` (staying far below Google's 100-live-token cap).
     - Google OAuth Consent Screen published **"In Production" (unverified)** so refresh tokens do **not** expire after 7 days (Testing mode cap).
     - Supports **1-tap Backup Now**, snapshot history listing, 1-tap restore, and optional weekly in-app backup reminder banner.
   - **Layer 3 — Manual Portable Files (Tertiary):**
     - **Full JSON Backup Envelope:** `{ format: "finpulse-backup", schemaVersion, exportedAt, timezone, encrypted, sha256Checksum, payload }`. Validates structure + SHA-256 integrity before touching local data.
     - **Optional Passphrase Encryption:** Zero-knowledge Web Crypto `PBKDF2 + AES-GCM-256` with random salt & IV (applied identically to encrypted Drive snapshots and encrypted local JSON files). UI displays an explicit warning that **lost passphrases cannot be recovered** (no backdoor).
     - **Import Modes:** **Merge** (idempotent Last-Write-Wins via `updatedAt`, preserving newer local edits and adding missing records) or **Full Replace** (clears local store, inserts backup inside a single atomic recovery flow, marks dirty for cloud push — guarded by **double confirmation** + optional automatic pre-replace safety download).
     - **CSV Export:** Works for both the filtered History view and full ledger export. Prepends **UTF-8 BOM (`\uFEFF`)** so Windows Excel displays Bengali text (`মানিব্যাগ`, `৳`) properly, and neutralizes CSV formula injection (prefixing leading `=`, `+`, `-`, `@`, `\t`, `\r` on **text columns only**, never corrupting negative numeric amount columns).

---

### 2.5 UI/UX Architecture & Responsive Strategy

- **Mobile Navigation (Android `< 768px`):** Fixed 5-tab bottom bar (`Home`, `History`, `Analytics`, `Wallets`, `More / Settings`) sized for comfortable thumb reach and Android safe-area insets.
- **Windows Desktop Layout (`>= 1024px`):** Collapsible left navigation sidebar + persistent top bar + responsive 2–3 column bento grids (Home Dashboard & Analytics) + side-drawer modals for fast entry without losing ledger context. Tablet breakpoints bridge smoothly between them.
- **Persistent Top Bar:** Month Switcher (`< Dec 2026 >`), 4-state Sync Status Badge, Privacy Mask toggle (`👁️`), Quick Search trigger (`/`).
- **Desktop Keyboard Shortcuts (suppressed when focus is inside text inputs/textareas/selects/contenteditable):**
  - `N`: New Expense quick-add drawer
  - `I`: Add Income drawer
  - `T`: Transfer drawer
  - `/`: Focus global History / quick search
  - `P`: Toggle Privacy Mask
  - `Esc`: Close active modal / drawer / popover
- **Visual System:** Dark & Light themes (respecting system preference with manual override), strict `tabular-nums` alignment on all numeric figures, manual `৳` formatter (`en-US` / `en-IN` toggle, hide `.00`), accessible focus rings and contrast ratios, semantic tokens:
  - Emerald: Savings, On-Track, Synced
  - Amber: 80–99% Warning, Offline pending, Over-allocation warning
  - Rose / Red: Overspend >100%, Negative Safe to Spend, Sync Error
  - Blue / Slate: Neutralized balance status, Syncing
- **In-App Smart Reminder Banners (Option C):** Computed locally on app open/resume (100% offline, dismissible per day/item):
  1. Daily check-in banner (after configured local time, e.g. 22:00, if zero expenses logged for today).
  2. Upcoming fixed bills (due within configurable N days, default 3) & overdue bills.
  3. Expected tuition payments due today/soon or overdue for the active month.
  4. Optional weekly Drive/local backup reminder banner (when last backup exceeds 7 days).
- **Offline-Capable Charting:** Chart.js canvas components bundled into the app shell precache (zero CDN fonts or chart scripts). Tooltips, legend labels, and axes automatically honor light/dark theme tokens and the Privacy Mask. Tap/click interactions drill straight into the filtered underlying transactions list below each chart.

---

## 3. Complete End-to-End Phased Implementation Roadmap

### Phase Overview & Dependency Chain

```mermaid
flowchart LR
    P0["Phase 0: Foundation & Benchmarks"] --> P1["Phase 1: Schema & Primitives"]
    P1 --> P2["Phase 2: Auth & App Shell"]
    P2 --> P3["Phase 3: Accounting Engine"]
    P3 --> P4["Phase 4: Sync Engine"]
    P4 --> P5["Phase 5: Categories, Wallets & Onboarding"]
    P5 --> P6["Phase 6: Logging, Splits & Ledger"]
    P6 --> P7["Phase 7: Income, Tuition & Debts"]
    P7 --> P8["Phase 8: Recurring, Goals & Ritual"]
    P8 --> P9["Phase 9: Dashboard & Savings Center"]
    P9 --> P10["Phase 10: Offline Analytics & Waste"]
    P10 --> P11["Phase 11: Trash, PIN, Settings & Layer 3"]
    P11 --> P12["Phase 12: Drive Backup & Security Audit"]
    P12 --> P13["Phase 13: E2E, CI/CD, Deploy & DR"]
```

---

### Phase 0: Project Foundation, Tooling, Architecture & Environment Baseline

- **Phase Title & Objective:** Establish a clean, verified greenfield unified-package repository configured for strict TypeScript, React 19, Tailwind CSS v4, Cloudflare Workers (Static Assets) + D1, Hono, Drizzle ORM, Dexie.js v4, `vite-plugin-pwa` (`injectManifest`), Chart.js, Vitest, and Playwright — with platform benchmarks completed before writing domain logic.
- **Prerequisites / Dependencies:** None (greenfield workspace containing only `finpulse-prd-v1-1.md`).
- **Detailed Functional & Technical Scope:**
  - Initialize Git repository with public-repo secret hygiene (ignore rules for env/local state/build outputs, sanitized example environment template listing required variable placeholders with zero real values).
  - Configure a single unified package with strict TypeScript checking, linting, formatting, React 19 + Tailwind CSS v4, Vite, `@cloudflare/vite-plugin`, and client-scoped `vite-plugin-pwa` (`injectManifest` strategy).
  - Configure a minimal Hono Worker serving `/api/health` alongside Static Assets, plus local D1 binding and Drizzle ORM configuration.
  - Implement an automated migration post-processing check that rewrites `PRAGMA foreign_keys = OFF` to `PRAGMA defer_foreign_keys = ON` on Drizzle-generated SQLite rebuild migrations.
  - Configure edge response header rules ensuring the service worker script and web manifest are always revalidated (never aggressively cached) and HTML omits strict `COOP: same-origin` (preserving Google popup OAuth).
  - Benchmark D1 `db.batch()` statement execution locally to lock in a safe conservative batch chunk size, and verify compatibility between local Node 24, Vitest, and the current Cloudflare Vitest integration plugin.
  - Build a minimal installable blank PWA shell (valid web manifest, icons placeholder, custom SW with `cleanupOutdatedCaches()`, `precacheAndRoute`, `skipWaiting()`, `clientsClaim()`, `/api/*` navigation denylist, and `vite:preloadError` reload guard protected against offline reload loops).
  - Create a starter GitHub Actions check running lint, type-check, and build verification on PRs and pushes.
- **Accounting, Data & Integration Contracts:**
  - Zero domain tables or business calculations exist yet; `/api/health` returns minimal non-sensitive status only.
  - Static-asset routing must never shadow `/api/*`, and SW navigation fallback must never intercept `/api/*`.
  - No real credentials, email addresses, OAuth IDs, or secrets may exist in tracked files.
- **Cross-Phase Compatibility & Non-Conflict Rules:**
  - Keep the Vite client vs Worker build environment boundary clean so future browser-only libraries (Dexie, Chart.js, Web Crypto) never bleed into the Worker bundle.
  - Keep the custom SW modular so future cache rules or updates require zero rewrite of plugin config.
  - Preserve strict TypeScript and ESLint rules so every later phase passes CI without relaxing checks.
- **Verification & Definition of Done (DoD):**
  - Clean local install, type-check, lint, build, and local Worker + Static Assets dev server all succeed.
  - `/api/health` responds from Hono/Worker while SPA routes fall back to the app shell and work offline after SW registration.
  - Web manifest passes basic installability check; SW script/manifest headers verify no immutable caching.
  - Drizzle → D1 migration PRAGMA rewrite utility verified on a synthetic table-rebuild case; D1 batch chunk size recorded in project docs/notes.
  - Starter CI workflow passes green.

---

### Phase 1: Core Data Schema, Domain Primitives & Exact Monetary Utilities

- **Phase Title & Objective:** Define the complete mirrored data model across local Dexie (IndexedDB) and cloud D1 (via Drizzle ORM), together with battle-tested monetary, formatting, timezone, validation, and safe calculator primitives shared across client and server.
- **Prerequisites / Dependencies:** Phase 0 verified and passing.
- **Detailed Functional & Technical Scope:**
  - Implement exact signed integer-paisa monetary helpers (convert user decimal/integer input to paisa, round half-up deterministically, safe addition/subtraction/division guards against floating-point artifacts and `NaN`/`Infinity`).
  - Implement the BDT currency formatter supporting configurable symbol, Western (`৳125,000`) and Lakh/Crore (`৳1,25,000`) grouping via raw `en-US`/`en-IN` number formatting + manual symbol prefix (negative sign placed before symbol: `-৳1,234`), and toggling hiding `.00` on whole Taka. Never pass `currency: 'BDT'` to `Intl.NumberFormat`.
  - Implement timezone-aware calendar & month-boundary utilities defaulting to `Asia/Dhaka` (UTC+6): deriving `YYYY-MM-DD`, `monthKey` (`YYYY-MM`), days in month, inclusive remaining days (`D_rem >= 1`), leap-year/month-end day clamping (29/30/31), ISO/anchored weekly `cycleKey` derivation, and completed-month enumeration.
  - Implement a safe inline calculator expression parser (supporting `+`, `-`, `*`, `/`, parentheses, decimals, unary minus, rounded cleanly to integer paisa) using zero `eval` or `new Function`.
  - Implement shared Zod validation schemas and the mirrored relational schema across Dexie and D1 for all conceptual entities listed in §2.1: Preferences, Categories (2-level), Wallets (`isOnBudget` + `containerType`), Transactions (`kind`, split flag, linked fee parent, tuition/recurring/debt refs), Transaction Splits, Quick Templates, Recurring Rules & Occurrences (unique `(ruleId, cycleKey)`), Tuition Students (with `archivedFromMonth`), Contacts & Debt Entries, Monthly Goals, Category Reallocations, Savings Goals, plus the server-only **Global Sync Sequence State (`sync_state`)** single-row counter table and Drive Credentials table.
  - Include the full Sync Metadata Envelope (`id`, `createdAt`, `updatedAt`, `deletedAt`, `deviceId`, `syncSeq`) and required indexes (`(syncSeq, id)`, `deletedAt`, date/wallet/category/tuition/recurring indexes) on every synced table.
  - Define starter seed presets (example Bengali/English categories with `"General"` sub-category convention, default preferences) as pure data factories (applied later during onboarding, never forced on blank restore).
- **Accounting, Data & Integration Contracts:**
  - All monetary fields across Dexie, D1, and Zod schemas are strict integers (paisa); floats rejected at validation boundary.
  - Category depth capped at 2; recurring occurrence uniqueness strictly enforces `(ruleId, cycleKey)`.
  - D1 migrations cleanly execute with `PRAGMA defer_foreign_keys = ON` and soft-delete semantics (no cascading hard deletes destroying audit history).
  - Starter defaults match confirmed decisions (Western grouping, hide `.00`, `Asia/Dhaka`, Micro-Leakage `৳50` `want_only`, PRD L157 toggle `false`, `Essential` default necessity).
- **Cross-Phase Compatibility & Non-Conflict Rules:**
  - Do not build sync networking, UI views, or auth guards in this phase — keep schemas and pure utilities independently importable by both client and Worker.
  - Leave Dexie schema versioning clean for additive future indexes without breaking Phase 1 table contracts.
  - Ensure all Zod schemas remain backwards-compatible for backup envelope serialization in Phase 11.
- **Verification & Definition of Done (DoD):**
  - Comprehensive unit tests verify: integer-paisa rounding & overflow checks; BDT formatter across Western/Lakh-Crore, negative numbers, `.00` vs `.50`/`.05`, and Bengali digits disabled; `Asia/Dhaka` midnight rollover boundary (e.g., `2026-12-31T18:05:00Z` maps to `2027-01-01`); leap-year clamping (Feb 28/29); weekly/quarterly/yearly cycle keys; safe calculator expressions (precedence, parentheses, decimals, division by zero, malicious strings rejected safely).
  - Local D1 migrations apply cleanly from scratch via Wrangler; Dexie opens and executes basic CRUD/index queries in test harness.
  - Lint, type-check, unit tests, and build pass green.

---

### Phase 2: Single-User Authentication, Allowlist & Offline-Resilient App Shell

- **Phase Title & Objective:** Deliver fail-closed single-user Google authentication paired with an offline-surviving session design, responsive Mobile + Windows Desktop app shell, theme system, Privacy Mask foundation, persistent top bar, and keyboard shortcut framework.
- **Prerequisites / Dependencies:** Phase 0 and Phase 1 verified and passing.
- **Detailed Functional & Technical Scope:**
  - Implement server authentication endpoints on Hono: verify Google ID token via `jose` against Google JWKS (issuer, audience, expiry, `email_verified`), enforce exact case-insensitive match against the configured allowlisted-email Worker secret (reject all others with `403`), issue and clear signed `HttpOnly; Secure; SameSite=Lax` session cookies, expose minimal session-status check.
  - Enforce fail-closed middleware across all private `/api/*` endpoints (returning `401` when unauthenticated or expired).
  - Implement offline session resilience: cache non-sensitive local auth/profile state so once signed in on a device, **expired sessions or offline states never lock the user out** of local views or writes; expose a clean inline re-auth state reserved for cloud sync / Drive actions.
  - Build the responsive app shell:
    - Mobile (`< 768px`): 5-tab bottom navigation bar (`Home`, `History`, `Analytics`, `Wallets`, `More / Settings`) with safe-area padding.
    - Desktop (`>= 1024px`): Collapsible left sidebar with smooth navigation and wide bento content container.
    - Persistent top bar: Month Switcher (`< MMM YYYY >` synced via shared app state), 4-state Sync Status Badge slot (stubbed cleanly to `Offline`/`Idle` until Phase 4 wires live state), Privacy Mask toggle (`👁️`), Quick Search trigger.
  - Implement Light / Dark / System theme support with `tabular-nums`, semantic status color tokens (Emerald/Amber/Rose/Blue), and accessible contrast/focus rings.
  - Implement the **Privacy Mask core store & reusable masked monetary display primitive** (persisted across reloads, masks values as `****`, updates document title safely if numeric figures ever appear) so every subsequent feature UI inherits Privacy Mask support automatically.
  - Implement desktop keyboard shortcut listener (`N`, `I`, `T`, `/`, `P`, `Esc`) that dispatches cleanly to registered handlers and strictly ignores keystrokes while focused inside form inputs, textareas, selects, or editable elements.
  - Build the Sign-In view (clean branded entry, clear error message on unauthorized email, offline continue path if previously authenticated on device) and stubbed route placeholders for the 5 core tabs plus a clean SW update notification toast (if waiting) without disrupting offline work.
- **Accounting, Data & Integration Contracts:**
  - Zero domain data exposed on any unauthenticated API call (`401`/`403`).
  - Month Switcher emits canonical `YYYY-MM` anchored in the user's configured timezone.
  - Privacy Mask state stays strictly device-local (never breaks or triggers cloud sync noise).
- **Cross-Phase Compatibility & Non-Conflict Rules:**
  - Leave typed shortcut hooks (`N`, `I`, `T`, `/`, `Esc`) and top-bar Sync Badge props extensible so Phases 4, 6, and 10 plug in without modifying shell layout.
  - Reuse the masked monetary display primitive in all future phases — never bypass it with raw currency strings.
  - Keep session cookie auth cleanly decoupled from Google Drive OAuth code exchange added in Phase 12 (same Google OAuth app, separate server endpoint & scope grant).
- **Verification & Definition of Done (DoD):**
  - Integration tests verify: valid allowlisted token mints cookie & passes `/api/*`; non-allowlisted email returns `403`; unverified email returns `403`; tampered/expired/missing cookie returns `401`; logout clears cookie.
  - Automated + manual checks confirm: offline launch with expired cookie stays unlocked on app shell; Privacy Mask (`P` and button) toggles and persists across reload; Month Switcher steps across year boundaries (`Dec 2026 ↔ Jan 2027`); keyboard shortcuts fire outside inputs and stay silent inside inputs; responsive layouts verified at mobile (`390×844`) and desktop (`1440×900`) viewports in both light and dark modes.
  - Lint, type-check, tests, and build pass green.

---

### Phase 3: Pure Accounting & Calculation Engine (Test-First Core)

- **Phase Title & Objective:** Implement the entire deterministic, integer-paisa financial calculation engine as a pure, side-effect-free domain layer covering **all 6 PRD formulas and every confirmed accounting edge case** — proven by an exhaustive automated test suite before any complex feature UI consumes it.
- **Prerequisites / Dependencies:** Phase 1 data model and primitives verified and passing. (May rely on Phase 2 types/preferences conventions; zero UI dependency.)
- **Detailed Functional & Technical Scope:**
  - **Balance & Rollover Derivation (Formula 1):** Compute wallet-level balances from `openingBalancePaisa` + active transactions, month-by-month `OpeningRollover_M`, `OnBudgetIncome_M`, `OffBudgetIncome_M`, `TotalIncome_M`, `OnBudgetExpense_M` (On-Budget only incl. On-Budget transfer fees), `NetTransfersToOffBudget_M`, `NetLendingOutflow_M` (On-Budget receivable & payable flows), `OnBudgetBalanceAdjustments_M`, `OffBudgetBalanceAdjustments_M`, and `ClosingOnBudgetBalance_M` starting from $M_0$ through any target month $M$. Handle backdated changes and wallets introduced mid-timeline cleanly.
  - **Net Worth & Debt Totals:** Derive `OnBudgetTotal`, `LiquidSavingsBalance`, `InvestmentsBalance`, `TotalWealthSavings`, `BaseNetWorth`, `TotalReceivablesOutstanding`, `TotalPayablesOutstanding`, and `NetWorthWithDebt` (`+ Receivables - Payables`).
  - **Safe to Spend & Recurring Reserves (Formula 2):** Compute unpaid reserved fixed bills for month $M$ (both `reserve_manual` and `auto_deduct` occurrences pending in month $M$; exclude skipped, paid, and prior-month overdue; handle `Weekly` 4–5x and `Quarterly`/`Yearly` due-month-only rules), producing signed (never clamped) `SafeToSpend_M`.
  - **Effective Limit, Overspend Neutralization & Safe Daily Spend (Formulas 3 & 4):** Compute `RawOverspend_M`, `CarriedOverspend_{M-1}` (`full`, `partial`, `fresh_start`, `none`), `EffectiveLimit_M = max(0, Base - Carried)`, unset-month expiration rule, no double-spill beyond `BaseLimit`, prior-month status badge descriptors (`Neutralized` / `Partial` / `Unadjusted` / `Pending Review`), `SafeDailySpend_M` (`D_rem >= 1`), and tiered alert states (`<80%`, `80–100%`, `>100%`).
  - **Savings Engine, Sinking Funds & Emergency Runway (Formulas 5 & 6):** Compute symmetric `SavedThisMonth_M` (`On-Budget → Savings/Investment` + `OffBudgetIncome_M` + optional PRD L157 direct receivable repayments), `WithdrawnThisMonth_M` (`Savings/Investment → On-Budget` + payable repayments & Off-Budget transfer fees/charges from `Savings/Investment`), *Liquid Savings* vs *Investments* flow sub-breakdowns, `NetSavings_M`, `SavingsRate_M` (using `TotalIncome_M` denominator), drift-free `Savings ↔ Investment` internal reallocation handling, exact `TotalWealthSavings` conservation reconciliation, Month-by-Month Savings Ledger series, Sinking Fund `UnallocatedSavings` (strictly vs `LiquidSavingsBalance`) + over-allocation warning + monthly required contribution, and `RunwayMonths` over up to last 3 completed months with `Essential` expense data (`null` when 0, strictly vs `LiquidSavingsBalance`).
  - **Budget Streaks:** Compute separate closed-month streaks for **Within Spending Limit** and **Met Savings Target**, skipping unset months without breaking streaks.
  - **Splits, Category Caps, Reallocations & Analytics Aggregations:** Receipt-level vs line-item-level aggregations (Category Parent/Sub drill-down, Essential vs Want split, configurable Micro-Leakage `want_only` vs `all` line items, Top 5 Biggest Expenses by receipt, Daily Spending Trend w/ reference line & spike flags, Wallet-Wise spending, MoM delta %, 2+ consecutive months sub-category overspend callout, 6M/1Y multi-month trends, cumulative Total Wealth/Liquid Savings curve), and single-month Category Budget Reallocation caps.
  - **Tuition Status Derivation:** Compute `PAID`/`PARTIAL`/`UNPAID`, received amount, and expected-vs-received totals dynamically from active linked `Income` transactions (preserving archived students in past months via `archivedFromMonth`).
- **Accounting, Data & Integration Contracts:**
  - Soft-deleted records (`deletedAt != null`) are strictly excluded from every calculation.
  - Every mathematical invariant in §2.2 holds identically across arbitrary month sequences; zero floating-point drift (all outputs in integer paisa, ratios cleanly specified).
  - Split receipts never double-count; `Balance Adjustment`, transfers, and debt movements never pollute `TotalIncome_M`, `OnBudgetIncome_M`, or `OnBudgetExpense_M`.
  - Pure inputs → deterministic outputs (zero IndexedDB/network/clock side effects; pass `todayLocalDate` explicitly for deterministic testing).
- **Cross-Phase Compatibility & Non-Conflict Rules:**
  - Treat this engine as the **single source of truth**: no later UI phase (Phases 5–10) may duplicate balance, rollover, limit, savings, tuition, or analytics math.
  - Keep output contracts cleanly shaped for both dashboard summary cards, Home breakdowns, Analytics chart series, and CSV/review summaries.
- **Verification & Definition of Done (DoD):**
  - Exhaustive unit + scenario test suite explicitly asserts:
    - PRD Journeys 1, 3, 4, and 5 numbers to the exact paisa.
    - Backdated expense in Month 1 cascading rollovers & Month 2 neutralization dynamically.
    - `Savings ↔ Investment` transfer preserving `TotalWealthSavings` with zero drift, `On-Budget → Investment` & `Investment → On-Budget` (e.g., matured DPS/FDR) symmetric in `NetSavings_M`, and `Off-Budget Balance Adjustment` preserving exact `TotalWealthSavings` conservation identity.
    - Direct `Off-Budget Income` (e.g., dividend / tuition straight into Savings) incrementing `TotalIncome_M`, `SavedThisMonth_M`, `TotalWealthSavings`, and `SavingsRate_M` while leaving `OnBudgetBalance_M` untouched.
    - Off-Budget transfer fee/charge excluded from `OnBudgetExpense_M` & On-Budget Spending Limit (and deducted from `WithdrawnThisMonth_M`); On-Budget transfer fee included.
    - Split receipt (`৳500 Food + ৳300 Personal Care`) summing to `৳800` once in totals, splitting properly in Category/Essential-Want/Micro-Leakage.
    - Receivable repaid to Off-Budget Savings (toggle OFF vs ON) & Payable repaid from Off-Budget Savings.
    - Unset-month overspend expiration & `Carried > Base` no double-spill.
    - `SafeToSpend` negative display, Quarterly/Yearly reserve isolation, overdue prior-month bill exclusion.
    - Sinking Fund over-allocation warning, Runway with 0/1/2/3+ completed months, Streak skipping unset months.
    - Single-month Category Reallocation resetting in next month; Tuition status transitioning `UNPAID → PARTIAL → PAID → PARTIAL` on edit/delete.
  - Lint, type-check, and 100% engine test pass.

---

### Phase 4: Offline-First Bi-Directional Sync Engine & Conflict Protocol

- **Phase Title & Objective:** Implement resilient, idempotent, FK-safe bi-directional sync between Dexie.js and Cloudflare D1 over Hono APIs, complete with indexed `syncSeq` pull cursor, Last-Write-Wins conflict resolution, dirty outbox tracking, recurring dedup safety, retry/backoff, and live 4-state top-bar indicator.
- **Prerequisites / Dependencies:** Phases 1, 2, and 3 verified and passing (auth cookie middleware, D1 migrations, Dexie schema, sync metadata envelope).
- **Detailed Functional & Technical Scope:**
  - Implement Worker sync endpoints (protected by Phase 2 auth middleware):
    - **Push endpoint:** Accepts typed, Zod-validated entity batches; sorts/validates in strict parent-before-child topological FK order (§2.3); executes chunked D1 `db.batch()` calls that atomically increment the single-row `sync_state` counter and execute conditional LWW upserts (`incoming.updatedAt > existing.updatedAt`, tie-break `deviceId`, future clock-skew guard) stamped with that batch's `syncSeq`; enforces unique `(ruleId, cycleKey)` duplicate rejection; returns per-record accepted/stale-conflict payload so client converges cleanly.
    - **Pull endpoint:** Captures `snapshotSeq` from `sync_state` and queries changed rows across all synced tables strictly using the composite `(syncSeq, id)` index (`syncSeq > :fromSeq AND syncSeq <= :snapshotSeq`), paginated deterministically via `(snapshotSeq, tableIndex, lastSeq, lastId)` continuation tokens for both incremental deltas and fresh-device/bulk-import pulls.
    - **Optional Maintenance / Purge endpoint:** Safely executes 30-day soft-delete hard-purge in child-before-parent order so FKs remain intact across devices (also mirrored locally).
  - Implement client Sync Coordinator wrapping local mutations cleanly:
    - Transactional Dexie helper that stamps `updatedAt`, `deviceId`, increments pending tracking, and schedules debounced push.
    - Single-flight push-then-pull engine triggered by app launch, `online` event, `visibilitychange`, debounced post-write, and manual **"Sync Now"** tap.
    - Preserves edits made *during* an in-flight push (never clears dirty flag if local `updatedAt` advanced past pushed snapshot).
    - Pull application respects unpushed dirty local records (never overwrites newer pending local changes) and advances `lastSyncedSeq` atomically.
    - Exponential backoff with jitter on transient errors; clean paused state on `401` (prompts re-auth without blocking local use).
    - Handles recurring `(ruleId, cycleKey)` server rejection by seamlessly dropping the losing offline duplicate and adopting the canonical record.
  - Wire the real 4-state Sync Status Badge into Phase 2's top bar (`Synced`, `Syncing...`, `Offline • X pending`, `Sync Error — Tap to Retry` + manual Sync Now action & last-synced timestamp tooltip/popover).
  - Support fresh-device full bootstrap recovery flow (Journey 6 core: pulls from `cursor = 0` cleanly into empty Dexie with progress indicator).
- **Accounting, Data & Integration Contracts:**
  - Zero full-table scans on incremental pulls (`EXPLAIN QUERY PLAN` confirms index usage on `(syncSeq, id)`).
  - Push idempotency: retrying the exact same push batch twice produces identical D1 state and zero duplicate rows.
  - Tombstones (`deletedAt != null`) propagate consistently across devices and never resurrect deleted rows on stale pull.
  - Batch chunk sizes stay strictly within Phase 0 benchmarked limits and D1's 100 KB SQL / 100 bound-param caps.
- **Cross-Phase Compatibility & Non-Conflict Rules:**
  - All feature phases (Phases 5–12) **must** mutate synced tables exclusively through the transactional local mutation/outbox helper built here so `pendingCount`, `updatedAt`, `deviceId`, and sync triggers never drift.
  - Keep batch endpoints modular for future backup full-replace dirty-marking in Phase 11 (e.g., marking imported records pending for cloud push).
- **Verification & Definition of Done (DoD):**
  - Integration tests against local D1 + simulated multi-device Dexie instances verify:
    - Parent-before-child push ordering (e.g., new Parent → Sub-Category → Split Transaction + linked fee in one offline batch) succeeds with zero FK violations.
    - Concurrent offline edits resolve deterministically via LWW (`updatedAt` + `deviceId` tie-breaker) across Device A and Device B; stale loser converges immediately.
    - Offline soft-delete on Device A propagates to Device B; edit-during-sync is preserved.
    - Clock-skewed future timestamp is safely guarded.
    - Duplicate `(ruleId, cycleKey)` created offline on two devices converges to **exactly one** occurrence & transaction.
    - Fresh empty Device C pulls complete multi-table history accurately from `cursor = 0`, including a **bulk multi-page batch where >1 page of rows share the same `syncSeq`** (confirming zero skipped rows and atomic `lastSyncedSeq = snapshotSeq` advancement).
    - `EXPLAIN QUERY PLAN` confirms pull queries use the `(syncSeq, id)` index.
    - `401` expired session pauses sync without disabling local CRUD; top-bar badge transitions accurately across all 4 states.
  - Lint, type-check, tests, and build pass green.

---

### Phase 5: Categories, Multi-Wallet System, Transfers & First-Time Onboarding

- **Phase Title & Objective:** Ship Modules 1, 2, and 3 plus Journey 1 (First-Time Onboarding), allowing the user to configure their entire financial structure (wallets, On/Off-Budget separation, 2-level categories, budget reallocations, transfers with optional fees, balance reconciliation) offline and synced.
- **Prerequisites / Dependencies:** Phases 2, 3, and 4 verified and passing.
- **Detailed Functional & Technical Scope:**
  - **Module 1 — 2-Level Category & Sub-Category Manager:**
    - CRUD for unlimited Parent Categories (`Expense`, `Income`, `Savings/Investment` role) and Sub-Categories (icon/emoji, color token, drag-to-reorder + accessible keyboard/button reorder fallback, `Pin to Home` toggle, optional monthly spending cap).
    - Auto-create a `"General"` sub-category whenever a parent category is created or would otherwise lack selectable sub-categories.
    - **Safe Archival:** Attempting to delete a category with historical transactions/rules/templates archives it instead (hiding from new-entry selectors while preserving past reports); allow unarchive.
    - **Single-Month Category Budget Reallocation:** UI to shift cap amount from one sub-category to another strictly for the selected `monthKey` without altering any wallet balances.
  - **Module 2 — Multi-Wallet System & Wallets Tab:**
    - CRUD for unlimited wallets (full Bengali UTF-8 support e.g., `মানিব্যাগ`, icon/color, reorder, `isOnBudget`, `containerType`: `spending` / `savings` / `investment`, `isDefault`, `openingBalancePaisa` + effective date, safe archive).
    - **Quick Balance Reconciliation:** Enter *actual counted amount* → automatically generates a `Balance Adjustment` transaction for the exact signed delta (never affecting Income/Expense/Limits).
    - **Wallets Tab Summary Cards:** `On-Budget Total`, `Off-Budget Total` (showing `Liquid Savings` + `Investments` breakdown), and `Total Net Worth` with toggle to include **both** `+ Receivables - Payables` (wired to Phase 3 totals; live debt entries arrive in Phase 7).
  - **Module 3 — Money Flow & Transfer Engine:**
    - Transfer drawer/modal (accessible from Home action slot, Wallets tab, and `T` shortcut) supporting all 4 matrix directions (`On→On`, `On→Off Savings/Investment`, `Off→On`, `Off→Off`) with live preview of impact on **On-Budget Total**, **This Month's Savings**, and **Total Wealth**.
    - Optional inline **Transfer Fee** (defaults to Source wallet, editable to Target/other wallet) creating a linked `expense` transaction under a *Fees/Charges* sub-category with cascade edit and soft-delete (editing/deleting the transfer updates/deletes the linked fee; confirm clearly in UI).
  - **Journey 1 — 4-Step First-Time Onboarding Wizard:**
    - Triggered automatically when a newly signed-in account has zero wallets (skipped on fresh-device cloud restore once sync completes!).
    - Step 1: Set Opening Balances for starter wallets (e.g., `মানিব্যাগ`, `bKash`, `Savings Wallet`) creating clean Month 1 Rollover and Opening Savings without distorting Income or Savings Rate.
    - Step 2: Review/customize starter 2-level categories (including Fees/Charges & Tuition categories).
    - Step 3: Set current month's Max Spending Limit & Savings Target (saved into Monthly Goals record for Phase 8).
    - Step 4: Optional quick entry for existing Tuition Students & Old/Existing Receivables (cleanly creates Phase 1 entities immediately visible when Phases 7 UI lands — skippable).
- **Accounting, Data & Integration Contracts:**
  - All wallet balances display strictly from Phase 3 engine derivations; zero stored mutable balance fields.
  - Transfers block `sourceWalletId == targetWalletId` and non-positive amounts.
  - Category Reallocations validate positive integer paisa, distinct sub-categories, and bind strictly to the active `monthKey`.
  - Onboarding completes transactionally offline via Phase 4 outbox helper, syncing cleanly in background.
- **Cross-Phase Compatibility & Non-Conflict Rules:**
  - Never allow Onboarding to trigger before the initial fresh-device bootstrap pull finishes (preventing accidental duplicate starter wallets on Journey 6 recovery!).
  - Reserve clean sections inside the Wallets tab for Phase 7 (Tuition & Receivables/Payables) and Phase 9 (Sinking Funds & Savings Ledger) without layout churn.
  - Expose Transfer modal trigger cleanly to Phase 2's `T` shortcut and Phase 9's Home Hero button.
- **Verification & Definition of Done (DoD):**
  - E2E/integration + UI tests verify: Onboarding Journey 1 (`৳300` Cash + `৳200` bKash + `৳47,000` Savings → Month 1 Rollover `৳500`, Income `৳0`, Total Wealth `৳47,000`, Monthly Savings `৳0`); all 4 transfer matrix rows; transfer fee creation + cascade edit/soft-delete; Quick Balance Reconciliation creating `Balance Adjustment`; Category archival keeping historical labels intact; single-month budget reallocation reverting in `M+1`; offline mutations syncing cleanly to D1; Privacy Mask hiding all balances.
  - Lint, type-check, tests, and build pass green.

---

### Phase 6: Quick Daily Expense Logging, Templates, Split Transactions & Transaction Ledger

- **Phase Title & Objective:** Ship Modules 4 and 14 — enabling sub-2-second daily expense logging (with inline safe calculator, preset chips, Today's Mini-Log, 1-tap templates, split receipts, `#tags`, `Essential`/`Want`) plus the complete offline searchable/filterable History Ledger with 5-second Undo Toast and filtered CSV export.
- **Prerequisites / Dependencies:** Phases 3, 4, and 5 verified and passing.
- **Detailed Functional & Technical Scope:**
  - **Module 4 — Quick Daily Expense Logging System:**
    - Reusable **Quick-Add Expense Sheet/Drawer** (wired to `N` shortcut & Home pinned cards): pre-selects Default Wallet, defaults necessity to `Essential` (1-tap toggle to `Want`), configurable preset chips (e.g., `+৳20`, `+৳30`, `+৳50`, `+৳100`), inline safe calculator input (`20+35+15 → 70` showing live preview and rejecting invalid expressions safely without `eval`), sub-category picker (archived excluded), optional `#tags` autocomplete & chip entry, note, date (defaults to today in configured timezone; supports backdated entry triggering Phase 3 recalculation).
    - **Pinned Daily Sub-Category Tile Component** (ready to mount on Home Dashboard): displays `Sub-Category • Today: ৳X` + direct `+` button; tapping Today's Total expands **Today's Mini-Log** showing today's entries with 1-tap Edit/Delete.
    - **1-Tap Quick Templates:** CRUD manager + 1-tap strip that logs a full pre-configured transaction immediately (with undo toast) without opening a form.
    - **Split Transactions:** Toggle inside expense/income drawer to split one wallet payment across 2+ sub-categories under a single receipt, live remaining-amount balance bar (`Remaining: ৳0` required to save), per-line `Essential`/`Want`, `#tags`, and note. Collapsing back to 1 line converts cleanly to a standard transaction.
  - **Module 14 — Transaction History, Date-Wise Ledger & Search/Filter:**
    - Date-grouped chronological timeline with sticky/clear date headers showing each day's total spent and total income (using Privacy Mask primitive).
    - Instant offline search (`< 50ms`) across notes, category/sub-category names, wallet names, contact/student names (ready for Phase 7), `#tags`, and exact/partial numeric amounts.
    - Combinable multi-facet filters: Date Range (Today, Week, Month, Last Month, Custom), Transaction Kind, Parent/Sub-Category, Wallet (On-Budget / Off-Budget), Necessity (`Essential`/`Want`) + `#tags`, Min–Max Amount.
    - **Live Filtered Summary Bar:** Count (receipt count), Total Outflow, Total Inflow, and Average for the active filter set.
    - Tap any row to edit (handles normal, split, transfer+fee cascade, and `Balance Adjustment` cleanly); swipe/button delete soft-deletes (`deletedAt`) with a **5-second Undo Toast** restoring immediately without waiting for network.
    - **1-Tap Export Filtered View to CSV:** Client-side offline generation with **UTF-8 BOM (`\uFEFF`)** for Bengali Excel compatibility and **CSV formula-injection neutralization** on text fields only (preserving negative numeric amounts properly).
- **Accounting, Data & Integration Contracts:**
  - Split save executes atomically inside a single Dexie transaction enforcing `Σ split.amountPaisa == totalAmountPaisa` and `>= 2` lines.
  - Multi-entry logging creates distinct timestamped entries (3 rides = 3 rows, immediately summing in Today's Running Total).
  - Deleting a transfer cascades soft-delete to its linked fee; Undo restores **both** atomically.
  - Backdated edit/create immediately updates Phase 3 rollovers, spending limits, and analytics.
- **Cross-Phase Compatibility & Non-Conflict Rules:**
  - Export clean Quick-Add, Pinned Tiles, Templates Strip, and Search focus handlers so Phase 9's Home Dashboard mounts them directly with zero duplicated forms.
  - Editing/deleting a transaction linked to a Tuition Student or Debt Entry or Recurring Occurrence must leave clean hook callbacks for Phases 7 & 8 (status recomputation / linked debt consistency).
  - Reserve Recycle Bin restoration semantics cleanly for Phase 11 (soft-deleted rows past the 5-second Undo Toast remain recoverable for 30 days).
- **Verification & Definition of Done (DoD):**
  - Automated & manual tests verify: Journey 2 (offline 3× transport entries, `20+35+15` calculator, `+৳20` preset, Today's Running Total, Mini-Log edit/delete, pending sync badge); 1-tap template firing; Split receipt validation (`Remaining != 0` blocks save, valid split appears once in receipt totals & split by line); search across Bengali wallet names, `#tags`, amounts; combined multi-facet filters & live summary totals; 5-second Undo Toast restoring deleted record (and transfer+fee pair); CSV export checked for UTF-8 BOM + Bengali readability + `=SUM(...)` text neutralization while negative numeric values remain numeric.
  - Local CRUD/search benchmark confirmed under `50ms` on a synthetic 2,000-transaction dataset.
  - Lint, type-check, tests, and build pass green.

---

### Phase 7: Income, Student-Wise Tuition Tracker & Receivables/Payables Ledger

- **Phase Title & Objective:** Ship Modules 10 and 11 (and Journeys 3 & 5) — delivering general Income logging, the Student-Wise Tuition Board with single-source-of-truth status tracking, and the full cashflow-isolated Receivables & Payables Lending/Borrowing Ledger.
- **Prerequisites / Dependencies:** Phases 3, 4, 5, and 6 verified and passing.
- **Detailed Functional & Technical Scope:**
  - **Module 10 — Income & Student-Wise Tuition Tracker:**
    - General Income logging sheet/drawer (wired to `I` shortcut and `+ Add Money` hook): destination wallet (**any wallet** — On-Budget or Off-Budget Savings/Investment; shows concise helper note when choosing Off-Budget that it counts in `TotalIncome_M` & `NetSavings_M` without touching On-Budget cash), income sub-category, date, `#tags`, note, split toggle supported.
    - Tuition Student profiles: name, monthly fee, expected salary day (clamped 29–31), default receiving wallet, safe Archive (`archivedFromMonth` preserves historical boards).
    - Monthly Tuition Board (bound to active Month Switcher): displays active students with `PAID`, `PARTIAL`, `UNPAID` badges, expected vs received summary bar, and **1-tap "Mark Paid"** opening a pre-filled confirmation sheet (editable amount for partial payment, selectable destination wallet incl. Cash/bKash or direct Savings) that creates a linked `Income` transaction.
    - Dynamic single-source-of-truth check: editing/deleting that linked `Income` in History automatically recalculates the student's badge and received total.
  - **Module 11 — Receivables & Payables Ledger (Lending & Borrowing):**
    - Dedicated sub-views under Wallets tab: **Receivables ("Owed to Me")** with Total Receivable card, **Payables ("I Owe")** with Total Payable card, and **Settled Archive** (auto-moves contacts at `৳0`, resumable anytime with new lending/borrowing).
    - Person-wise detail view: current outstanding balance, optional due date, full chronological lending/repayment timeline.
    - **Add More Lending / Borrowing (`+`):** Two explicit modes:
      - *Deduct from / Add to Wallet:* updates wallet balance via cashflow-isolated linked ledger movement (never inflates Income or Expense!).
      - *Record as Old / Existing Due:* records pre-app balance with zero wallet movement.
    - **Partial & Full Repayment with Destination/Source Wallet Selection:**
      - Receivable repayment into On-Budget wallet → lowers `NetLendingOutflow_M`, raises On-Budget Balance, leaves `OnBudgetIncome_M` and `TotalIncome_M` untouched.
      - Receivable repayment directly into Off-Budget Savings wallet → raises `LiquidSavingsBalance`, leaves On-Budget Balance & `TotalIncome_M` untouched, respects Settings PRD L157 toggle (default: excluded from `NetSavings_M`).
      - Payable repayment from On-Budget wallet → increases `NetLendingOutflow_M`, lowers On-Budget Balance, leaves `OnBudgetExpense_M` untouched.
      - Payable repayment from Off-Budget Savings wallet → lowers `LiquidSavingsBalance`, counts as withdrawal in `WithdrawnThisMonth_M` (per confirmed rule).
    - Deleting/editing a wallet-linked debt entry keeps its linked wallet movement cleanly synchronized (cascade edit/soft-delete; never orphan balances!).
    - Updates Phase 5's Wallets Tab Net Worth toggle to show real live `+ Receivables - Payables`.
- **Accounting, Data & Integration Contracts:**
  - Strict cashflow isolation: zero debt movements appear in `TotalIncome_M`, `OnBudgetIncome_M`, `OnBudgetExpense_M`, or Spending Limit totals.
  - Repayment validation warns/prevents over-repaying beyond current outstanding balance (or explicitly directs excess as new reverse entry — never silently leaves corrupt negative balances).
  - Direct links from History Ledger rows let the user jump to the owning Student or Contact context (read/edit safely).
- **Cross-Phase Compatibility & Non-Conflict Rules:**
  - Reuse Phase 6's History rows, Privacy Mask, Undo Toast, and Phase 5's Wallet picker.
  - Expose pending tuition query cleanly for Phase 8's Month-Start Review Ritual & In-App Smart Reminder Banners and Phase 9's Home Upcoming Strip.
- **Verification & Definition of Done (DoD):**
  - End-to-end tests verify: Journey 3 (`৳5,000` tuition Mark Paid → `PAID`, On-Budget `+৳5,000`, transfer `৳3,000` to Savings → Monthly Savings `+৳3,000`, Total Wealth `৳50,000`); partial tuition payment (`PARTIAL` → History edit to lower amount updates status, delete reverts to `UNPAID`); Journey 5 (Rahim owes `৳5,000`, partial `৳3,000` repaid into Off-Budget Savings → Rahim `৳2,000`, Savings `+৳3,000`, On-Budget & Income untouched, toggle OFF keeps Monthly Savings untouched, toggle ON adds `৳3,000`); Old/Existing Due leaves wallet untouched; Payables workflow symmetric incl. Off-Budget Savings withdrawal; Settled archive & resume; Wallets Net Worth toggle verified (`+ Receivables - Payables`); offline CRUD + sync convergence.
  - Lint, type-check, tests, and build pass green.

---

### Phase 8: Recurring Bills, Monthly Goals, Overspend Neutralization, Review Ritual & In-App Reminders

- **Phase Title & Objective:** Ship Modules 7, 8, and 12, Journey 4 (Overspend Neutralization), and the Option C In-App Smart Reminder Banner Engine — delivering full month-to-month budget accountability, safe offline auto-deduction, and proactive on-open guidance without push infrastructure.
- **Prerequisites / Dependencies:** Phases 3, 4, 5, 6, and 7 verified and passing.
- **Detailed Functional & Technical Scope:**
  - **Module 12 — Recurring & Fixed Expenses Manager:**
    - CRUD for bill profiles: title, estimated amount, sub-category, default wallet, frequency (`Weekly`, `Monthly`, `Quarterly`, `Yearly`), due day (1–31, clamped to month-end), anchor date, processing mode (`Budget Reserve + 1-Tap Mark Paid` default vs `Auto-Deduct on Due Date`), pause/resume rule, and single-cycle **Skip/Pause Month** without deleting the rule.
    - Materialize occurrences deterministically per `(ruleId, cycleKey)` on app open/month change:
      - `reserve_manual`: reserves in `SafeToSpend_M` from Day 1; **1-tap "Mark Paid"** sheet allows variable amount edit (e.g., electricity bill) and creates the linked `expense` transaction.
      - `auto_deduct`: backfills `expense` transaction dated strictly on `scheduledDate` (`dueDate`, not `today`) when due date arrives or after offline catch-up, with 1-tap Undo/Edit; duplicate charges prevented locally and across devices via `(ruleId, cycleKey)`.
  - **Module 7 — Monthly Goals, Tiered Red Alerts & Overspend Neutralization Engine:**
    - Set/edit monthly **Max Spending Limit** and **Monthly Savings Target** for any month.
    - Tiered alert UI (reusable card + Home alert banner): `<80%` On Track, `80–100%` Yellow Early Warning + `Safe Daily Spend`, `>100%` prominent **Red Alert** showing exact overspend amount.
    - **Interactive Overspend Neutralization Prompt:** Automatically presented when setting/viewing Month `M+1`'s limit while Month `M` ended overspent (also editable anytime later):
      - **Full Neutralize (Adjust)** → deducts full deficit from `M+1` Effective Limit; marks `M` as `Overspent ৳X • Neutralized in [M+1]`.
      - **Partial Neutralize** → enter custom partial amount `0..deficit`.
      - **Fresh Start** → keeps full `M+1` Base Limit; marks `M` as `Overspent ৳X • Unadjusted`.
    - Display separate **Budget Streak Counters** (Within Spending Limit / Met Savings Target) skipping unset months.
  - **Module 8 — Guided Month-End / Month-Start Review Ritual:**
    - Dismissible 3-step card/wizard triggered automatically when entering a new calendar month (or triggered manually anytime from Settings/Goals):
      1. **Rollover & Sweep:** Shows leftover On-Budget balance per wallet with optional 1-tap **"Sweep Leftover to Savings"** (uses Phase 5 transfer contract).
      2. **Overspend Neutralization:** Embeds Neutralization Prompt when prior month had a Red Alert.
      3. **Unpaid Items Check:** Lists overdue/unpaid fixed bills and pending student tuitions from the prior month with inline Mark Paid / Skip actions.
  - **Smart Local In-App Reminder Banners (Option C — Zero Push Infra):**
    - Pure offline evaluator running on app launch, resume, and midnight boundary rollover; displays clean dismissible banners (plus settings screen to customize times/thresholds/toggles):
      1. Daily logging check-in banner (after configured local time, e.g., `22:00`, if zero expenses logged today).
      2. Upcoming fixed bills due within configurable N days (default 3) or overdue.
      3. Expected tuition payments due soon/overdue this month.
      4. Hook ready for Phases 11–12's weekly local/Drive backup reminder banner.
- **Accounting, Data & Integration Contracts:**
  - `Auto-Deduct` strictly guarantees at-most-once materialization per `(ruleId, cycleKey)` both locally and via Phase 4 cloud sync constraint.
  - Backdated edits to Month `M` dynamically recalculate Month `M`'s overspend and Month `M+1`'s `EffectiveLimit` and status badges immediately.
  - `Quarterly`/`Yearly` bills never reserve outside their due month; prior-month overdue bills never deduct from new month's `SafeToSpend`.
- **Cross-Phase Compatibility & Non-Conflict Rules:**
  - Export clean Goal/Alert Card, Upcoming Bills & Tuition Strip, Reminder Banner Container, and Review Ritual trigger for Phase 9's Home Dashboard.
  - Respect Phase 5's single-month Onboarding goal values without overwriting user entries.
- **Verification & Definition of Done (DoD):**
  - Automated & manual tests verify: Journey 4 (Jan limit `৳500`, spend `৳600` → Red Alert; Feb base `৳500` → Neutralize Full → Feb Effective `৳400` & Jan badge `Neutralized in Feb`; toggle to Partial `৳50` → Feb `৳450`; Fresh Start → Feb `৳500` & `Unadjusted`; backdate `৳40` into Jan → Feb dynamically drops to `৳360`); dual-device offline `Auto-Deduct` simulation yields **exactly 1 transaction** dated on `dueDate`; Feb 29/30/31 clamping; weekly 4–5 occurrences & quarterly single-month reserve; skip cycle removes reserve without deleting rule; 3-step Review Ritual incl. Sweep to Savings; all 3 in-app reminder banner conditions trigger cleanly offline with zero push permissions requested.
  - Lint, type-check, tests, and build pass green.

---

### Phase 9: Home Screen Dashboard Bento & Savings Center

- **Phase Title & Objective:** Ship the complete **Module 9 (Home Screen Dashboard)** across Mobile single-column and Windows Desktop 2–3 column bento layouts, plus the complete **Module 5 (Savings Center)** uniting Liquid Savings, Investments, Total Wealth, Withdrawal Transparency, Month-by-Month Ledger, Sinking Funds, and Emergency Fund Runway.
- **Prerequisites / Dependencies:** Phases 5, 6, 7, and 8 verified and passing.
- **Detailed Functional & Technical Scope:**
  - **Module 9 — Home Screen Dashboard:**
    - Responsive layout: Mobile single-column fast-scroll feed prioritized for 1-handed 2-second logging; Windows Desktop balanced 2–3 column bento grid with side-drawer workflows.
    - **In-App Reminder Banner Slot** & dismissible **Month-Start Review Ritual Card** at top when applicable.
    - **Hero Card:** Available On-Budget Balance (tapping opens transparent breakdown modal/sheet showing exact Formula 1 components: *Rollover + On-Budget Income − On-Budget Expense − Net Transfers to Off-Budget − Net Lending ± On-Budget Balance Adjustments*, plus a clear footnote when `OffBudgetIncome_M > 0`), **Safe to Spend** subtitle (red when negative), **On-Budget Wallet Pills** (`মানিব্যাগ: ৳300` | `বিকাশ: ৳200`, scrollable cleanly if many), direct **`+ Add Money`** (Phase 7 Income) and **`⇄ Transfer`** (Phase 5 Transfer) action buttons.
    - **Monthly Pulse Row:** **This Month's Savings Card** (optional toggle in Settings to also show/hide `All-Time Total Savings` / `Total Wealth`) and **Spending Limit & Burn Rate Card** (progress bar, tiered alert colors, `Safe Daily Spend`, Overspend Neutralization link/badge).
    - **Today's Quick-Add Grid:** Mounted Phase 6 pinned daily sub-categories with Today's Running Total, `+` buttons, expandable Mini-Log, plus 1-Tap Quick Templates strip (with graceful empty-state hint to pin categories/create templates).
    - **Upcoming Bills & Tuition Strip:** Highlights fixed bills due within 3 days / overdue and pending tuition payments with inline **Mark Paid** actions.
  - **Module 5 — Savings Center (Dedicated view inside Wallets/Savings Hub):**
    - Clear 3-part Wealth Header honoring A6: **Liquid Savings**, **Investments**, and **Total Wealth** (eliminating any Savings→Investment drift confusion).
    - **This Month's Withdrawal Transparency Card:** `Saved`, `Withdrawn`, and `Net Savings` (with *Liquid Savings* vs *Investments* flow sub-lines) + `Savings Rate %` (over `TotalIncome_M`) + monthly target progress bar & Savings Streak badge.
    - **Month-by-Month Savings Ledger:** Historical table/cards listing every month's `Saved`, `Withdrawn`, `Net Savings`, `Savings Rate %`, and cumulative ending wealth.
    - **Savings Goals (Sinking Funds):** CRUD for named virtual pots (target amount, allocated amount, optional target date, progress bar, monthly required contribution indicator), live **`Unallocated Savings`** line (`Liquid Savings - Σ Allocated`), and clear amber over-allocation warning (never blocks edits).
    - **Emergency Fund Runway Card:** Displays calculated months of average `Essential` expense coverage (with footnote explaining 3 completed months window and `—` graceful empty state when insufficient history).
- **Accounting, Data & Integration Contracts:**
  - Every displayed value pulls exclusively from Phase 3 engine derivations — zero duplicate UI math.
  - Every monetary value and breakdown uses Phase 2's Privacy Mask primitive cleanly.
  - Quick actions (`+`, `+ Add Money`, `⇄ Transfer`, `Mark Paid`) reflect instant optimistic updates (`< 50ms`) across Hero, Pills, Pulse Row, and Savings Center simultaneously via Dexie live queries.
- **Cross-Phase Compatibility & Non-Conflict Rules:**
  - Keep desktop bento grid spacing and typography aligned with Phase 10's Analytics bento grids for visual continuity.
  - Preserve full keyboard shortcut wiring (`N`, `I`, `T`, `/`, `P`, `Esc`) and Month Switcher reactivity (switching months updates Hero, Pulse, Upcoming, Savings Transparency, and Runway context cleanly).
- **Verification & Definition of Done (DoD):**
  - Full visual & functional verification across mobile (`390×844`) and desktop (`1440×900`) viewports in both light and dark modes (zero horizontal overflow, clean `tabular-nums` alignment, Bengali names wrapping gracefully).
  - Transparent Hero breakdown reconciles **to the exact paisa** against Formula 1 across mixed Income, Expense, Splits, Transfers, Fees, Lending, and Balance Adjustments.
  - Sinking Fund over-allocation triggers amber warning & negative `Unallocated Savings` without blocking save; Emergency Runway handles 0/1/2/3+ completed months gracefully; Privacy Mask hides every Dashboard and Savings Center figure; offline launch and interaction feel instantaneous.
  - Lint, type-check, tests, and build pass green.

---

### Phase 10: Offline Monthly Analytics, Charts & Money Waste Detector

- **Phase Title & Objective:** Ship **Module 13** completely — delivering fast, 100% offline Chart.js visualizations, interactive tap-to-drill transaction lists, multi-month Goal/Neutralization visuals, the Money Waste & Leakage Detector, and 6M / 1Y trend views, all fully Privacy-Mask-aware.
- **Prerequisites / Dependencies:** Phases 3, 6, 7, 8, and 9 verified and passing (chart data feeds directly from Phase 3 engine aggregations).
- **Detailed Functional & Technical Scope:**
  - Build themed, responsive, offline Chart.js wrapper components (shared dark/light palettes, crisp canvas scaling for HiDPI Windows & Android screens, zero network font/CDN deps, **Privacy Mask** automatically scrubbing Y-axis ticks, data labels, and hover tooltips).
  - **Monthly KPI Strip** (bound to Month Switcher): Opening Rollover, `Total Income` (footnoting `OffBudgetIncome_M` when `> 0`), `On-Budget Expense`, Net Savings & Savings Rate % (over `TotalIncome_M`), Closing On-Budget Balance.
  - **Core Monthly Charts:**
    1. **Category Breakdown (Donut Chart):** Parent categories at top level; tap any parent slice to drill down into its Sub-Categories (with breadcrumb back button).
    2. **Daily Spending Trend (Bar/Area Chart):** Day 1–31 spending with dashed Daily Average / Limit Reference Line; spike days highlight automatically.
    3. **Income vs. Expense vs. Savings (Grouped Bar Chart).**
    4. **Wallet-Wise Spending (Horizontal Bar Chart).**
  - **Goal & Neutralization Multi-Month Visuals:** Color-coded monthly comparison bars — **Emerald** (`On Track`), **Rose/Red** (`Over Budget — Unadjusted`), **Blue/Amber Balance Indicator** (`Overspent — Neutralized in Next Month` / `Partial`).
  - **Money Waste & Leakage Detector:**
    - **Essential vs. Want Split** (exact amount & percentage).
    - **Micro-Leakage Card:** Aggregates small line items (default `Want` items `<= ৳50`, showing configurable threshold & quick toggle to include All expenses ≤ threshold).
    - **Recurring Overspend Callout:** Highlights sub-categories exceeding their effective cap (respecting single-month reallocations!) for 2+ consecutive months.
    - **Top 5 Biggest Expenses** (receipt-level totals) & **MoM Comparison Badges** (e.g., *"Spending 12% lower than last month"*, gracefully omitted when prior month is `৳0`).
  - **Multi-Month / Yearly View (`6M` / `1Y` Toggle):** Income vs. Expense trend line and **Cumulative Wealth / Liquid Savings Growth Curve** (distinguishing Liquid Savings vs Total Wealth clearly).
  - **Interactive Tap-to-Drill:** Tapping any chart bar, donut slice, spike day, waste bucket, or Top-5 item displays the exact matching underlying transactions directly below (reusing Phase 6 row component + edit/delete access).
  - Graceful empty states on zero-transaction / first-month views (helpful hints, zero crashed/blank canvases).
- **Accounting, Data & Integration Contracts:**
  - Every chart sums identically to the KPI strip and History Ledger (split receipts accounted by line in Category/Waste/Essential-Want charts and by receipt in Top 5).
  - Zero double-counting of transfers, rollovers, `Balance Adjustments`, or receivables/payables in Income/Expense charts.
  - Re-renders smoothly without canvas memory leaks when switching months, toggling themes, toggling Privacy Mask, or toggling `6M`/`1Y`.
- **Cross-Phase Compatibility & Non-Conflict Rules:**
  - Keep Chart.js bundle lazy/code-split cleanly if helpful so initial Home offline launch stays well under `< 1.5s` while ensuring the SW precaches chart chunks for 100% offline use!
  - Respect Phase 2's Privacy Mask completely (also test hover tooltip masking and Y-axis formatting).
- **Verification & Definition of Done (DoD):**
  - Automated + visual checks verify: Analytics renders 100% offline (DevTools offline mode, zero failed requests); Parent → Sub-Category donut drill-down works; tap-to-drill displays exact underlying rows matching slice total; Neutralization colors match Jan/Feb Journey 4 states; Micro-Leakage defaults to `Want`-only line items & updates live on threshold/toggle change; 2-consecutive-month sub-category overspend callout triggers properly; `6M`/`1Y` curves display cleanly; Privacy Mask conceals all axes, labels, and tooltips; responsive desktop bento & mobile stacked layouts verified in light/dark themes.
  - Lint, type-check, tests, and build pass green.

---

### Phase 11: 30-Day Recycle Bin, Local PIN Lock, Consolidated Settings & Layer 3 Portable Backups

- **Phase Title & Objective:** Ship the 100% offline/local half of **Module 15** — 30-day Recycle Bin (Trash), optional local PIN Lock with Google re-auth recovery, **Layer 3 Manual Portable JSON/CSV Backup & Restore Engine** (with reusable zero-knowledge `PBKDF2 + AES-GCM-256` encryption, SHA-256 verification, LWW Merge, and atomic Full Replace), and the consolidated `More / Settings` hub.
- **Prerequisites / Dependencies:** Phases 2, 4, 6, 7, 8, 9, and 10 verified and passing (all domain entities finalized so portable backups capture 100% of app data).
- **Detailed Functional & Technical Scope:**
  - **30-Day Recycle Bin (Trash):**
    - Lists all soft-deleted transactions (and deleted linked fees/splits grouped clearly) with remaining days until permanent purge.
    - 1-tap **Restore** (clears `deletedAt`, restores linked transfer fee/debt consistency safely, marks dirty for sync) and **Delete Permanently** (with confirmation).
    - Automated safe purge sweeps items older than 30 days (children before parents, respecting FKs locally and triggering cloud purge cleanly when online).
  - **Optional Local PIN Lock:**
    - Configure 4–6 digit PIN (stored strictly device-locally as salted `PBKDF2` hash via Web Crypto) with auto-lock timeout (`Immediate`, `1 min`, `5 min`, `15 min`) and change/disable flows.
    - Full-screen lock overlay hiding app data on launch/resume after timeout; clear honest helper copy stating PIN is a **casual privacy lock (not full IndexedDB disk encryption)**.
    - **Forgotten PIN Recovery:** Offers online Google re-authentication verification that clears the local PIN **without wiping any unsynced local data**.
  - **Layer 3 — Manual Portable Files & Reusable Backup Core:**
    - **Full Backup JSON Export:** Produces versioned envelope (`format`, `schemaVersion`, `exportedAt`, `timezone`, `encrypted`, `sha256Checksum`, `payload`) capturing 100% of synced entities (excluding device-local PIN/session secrets).
    - **Optional Zero-Knowledge Passphrase Encryption:** Reusable Web Crypto `PBKDF2 + AES-GCM-256` helper with random salt & IV (shared directly by Phase 12 Google Drive snapshots). Clear UI warning: **no recovery backdoor if passphrase is lost**.
    - **Full Backup JSON Import:** File picker → format/version check → optional passphrase decrypt → SHA-256 checksum verification → clear preview summary (entity counts, date range) → user chooses:
      - **Merge:** Idempotent Last-Write-Wins (`updatedAt` + `deviceId`) preserving newer local edits and inserting missing records.
      - **Full Replace:** Guarded by **double confirmation** + optional pre-replace safety JSON download; atomically replaces local store and marks imported state pending for cloud push so other devices converge cleanly.
    - **Full Ledger CSV Export:** Exports all non-deleted transactions (with UTF-8 BOM + formula-injection neutralization on text fields only, split details surfaced clearly).
  - **Consolidated Settings Experience (`More / Settings`):** Cleanly organize Profile/Sync/Re-auth, Currency/Grouping/Decimals/Timezone, Reminders, Categories/Templates/Recurring shortcuts, Security (Privacy Mask, PIN Lock), Trash, and Manual Backup/Export (leaving a dedicated slot for Phase 12's Google Drive Snapshot controls).
- **Accounting, Data & Integration Contracts:**
  - Backup checksum verified *before* any destructive local write; corrupted/tampered/wrong-passphrase files fail cleanly with zero partial mutation.
  - Restoring/importing a full backup re-derives every balance, rollover, limit, savings total, and analytics view deterministically via Phase 3 — zero stale cached numbers possible.
- **Cross-Phase Compatibility & Non-Conflict Rules:**
  - Expose the backup envelope builder, zero-knowledge encryption/decryption utility, SHA-256 verifier, and Merge/Replace importer as clean reusable interfaces so Phase 12 consumes them directly with zero duplicated crypto or restore logic.
  - Reuse Phase 4's sync outbox helper on Trash restores and Backup Replace/Merge so cloud D1 and secondary devices stay synchronized.
  - Preserve Phase 2 offline resilience: forgetting a PIN offline shows a friendly message prompting internet for Google recovery while never wiping data.
- **Verification & Definition of Done (DoD):**
  - Automated tests verify: JSON export → checksum check → decrypt (valid & wrong passphrase rejected) → tamper rejection; Merge import LWW preserves newer local edits while adding missing records; Full Replace replaces atomically & marks dirty; Trash restore restores normal + transfer/fee pair; >30-day purge removes children before parents with zero FK errors; PIN salted-PBKDF2 verify/lock/timeout & Google re-auth clear preserves unsynced local records; CSV UTF-8 BOM + formula escaping verified.
  - Lint, type-check, tests, and build pass green.

---

### Phase 12: Layer 2 Google Drive Snapshot Backup & Security/Privacy Audit Pass

- **Phase Title & Objective:** Ship **Layer 2 Google Drive Snapshot Backup** (`drive.file` + server-stored encrypted refresh token + popup OAuth flow) reusing Phase 11's backup/encryption/restore engine, and perform a thorough end-to-end **Security, Privacy Mask & Public-Repo Hygiene Audit** across the completed app before production rollout.
- **Prerequisites / Dependencies:** Phases 2, 4, 8, and 11 verified and passing (session cookie auth, sync engine, reminder banner hook, and reusable Layer 3 backup/crypto/restore engine).
- **Detailed Functional & Technical Scope:**
  - **Layer 2 — Google Drive Snapshot Backup (Secondary):**
    - Server endpoints (protected by Phase 2 auth middleware): OAuth auth-code exchange (`drive.file` scope) storing refresh token encrypted at rest in D1 (`AES-GCM-256` with Worker secret key — never returned to client); snapshot upload into visible `FinPulse Backups` folder (find-or-create folder cleanly); snapshot list; snapshot download; optional disconnect/revoke.
    - Client flow uses Google Identity Services `initCodeClient` with **`ux_mode: 'popup'`** (keeps installed standalone Android/Windows PWA intact; graceful redirect fallback if browser blocks popups). Avoids unnecessary repeated `prompt=consent` to preserve headroom under Google's 100-live-token cap.
    - 1-tap **"Backup to Drive Now"** (reusing Phase 11 envelope + optional passphrase encryption), snapshot browser showing timestamps/sizes/encrypted badge, 1-tap **Restore** (reusing Phase 11 checksum + Merge/Replace engine), and optional weekly in-app backup reminder banner (plugging into Phase 8's banner engine).
  - **Full Security, Privacy & Hygiene Audit Pass:**
    - Audit Privacy Mask coverage across every screen, modal, document title, Chart.js axis/label/tooltip, Breakdown Sheet, and Trash list.
    - Verify HTTP security headers (`X-Content-Type-Options`, `Referrer-Policy`, sensible CSP compatible with Google Identity Services, and explicitly confirming **no `COOP: same-origin`** blocking popup `postMessage`).
    - Verify zero sensitive tokens, Drive credentials, session secrets, or personal emails exist in `localStorage`, browser bundles, console logs, error payloads, or tracked repo files.
- **Accounting, Data & Integration Contracts:**
  - Server Drive credentials table is strictly excluded from client sync pull and all JSON/CSV exports.
  - Refresh token ciphertext in D1 is decrypted strictly inside Worker memory for Drive API calls and never logged or echoed to clients.
  - Snapshot restore executes the exact same checksum/decrypt/atomic import guarantees established in Phase 11.
- **Cross-Phase Compatibility & Non-Conflict Rules:**
  - Reuse Phase 11's backup/crypto/restore engine verbatim — zero parallel Drive-only serialization format.
  - Keep Drive OAuth grant completely isolated from Phase 2's login session cookie so disconnecting Drive never locks out sign-in or offline access.
- **Verification & Definition of Done (DoD):**
  - Automated tests verify: Drive server endpoints reject unauthenticated calls (`401`); refresh token stored encrypted in D1 (raw token absent in DB row & HTTP responses); mocked Drive API covers folder find-or-create, upload, list, download, revoked-token error handling, and disconnect; client handles popup-blocked fallback gracefully; end-to-end Drive-shaped encrypted snapshot round-trips cleanly through Phase 11's Merge/Replace importer; Privacy Mask & security-header audit checklist completed with zero findings.
  - Manual/staging verification (also finalized in Phase 13): real popup OAuth grant on Android/Windows standalone PWA, visible `FinPulse Backups` folder created in Drive, snapshot restore succeeds.
  - Lint, type-check, tests, and build pass green.

---

### Phase 13: End-to-End Verification, Full GitHub CI/CD, Production Deployment & Disaster-Recovery Drill

- **Phase Title & Objective:** Deliver production readiness — establishing the full **Public-Repo GitHub Actions CI/CD & security pipeline**, exhaustive **Playwright E2E + offline/PWA/performance/D1-query audits**, live **Cloudflare + Google production deployment**, and a verified **3-Layer Disaster-Recovery Drill** proving zero-data-loss resilience at **\$0.00/month**.
- **Prerequisites / Dependencies:** Phases 0 through 12 verified and passing.
- **Detailed Functional & Technical Scope:**
  - **Full Automated Test & E2E Suite (Playwright + Vitest):**
    - Automated Playwright E2E covering **all 6 PRD User Journeys** end-to-end (Onboarding, Offline 2-Second Transport Entry + Reconnect Sync, Tuition Mark Paid + Savings Transfer, Overspend Red Alert + Neutralization, Partial Loan Repayment to Savings, Fresh-Device Cloud Recovery) plus Split Transactions, Recurring `Auto-Deduct` dedup, Analytics drill-down, Trash Restore, Privacy Mask (incl. charts), PIN Lock, Backup Export/Encrypt/Import (Merge & Replace), CSV download, keyboard shortcuts, and responsive mobile + desktop dark/light screenshots/assertions.
    - Explicit Playwright offline simulation tests confirming app reload works offline after SW install, local CRUD works offline, chunk preload guard handles simulated stale-chunk deploy safely without infinite loop.
  - **Full Public-Repo GitHub Actions CI/CD & Security Suite:**
    - PR & `main` workflow (leveraging unlimited public Linux runner minutes): lint, strict type-check, unit/accounting tests, Dexie/D1 sync integration tests, production build check (incl. bundle size sanity), Playwright E2E across Chromium mobile & desktop viewports.
    - Security workflows (all \$0.00 on public repos): CodeQL SAST, Dependabot alerts + automated dependency updates, GitHub secret scanning & push protection, branch protection requiring green CI + CodeQL before merging to `main`.
    - Production deployment workflow (on `main` or gated manual trigger using repo secrets): applies D1 migrations cleanly (verifying PRAGMA rewrite & idempotency), deploys Worker + Static Assets to Cloudflare, executes post-deploy `/api/health` and asset/SW header smoke checks.
  - **Performance, Offline & Free-Tier Quota Audit:**
    - Benchmark local CRUD & search latency (`< 50ms` target) and offline cold-launch time (`< 1.5s` target) on representative multi-year dataset (e.g., 5,000+ transactions).
    - Lighthouse audit verifying PWA installability, offline readiness, accessibility basics, contrast, and asset optimization.
    - D1 query & Worker CPU audit: verify incremental sync pull uses `syncSeq` index (zero full-table scans), confirm Worker CPU time stays well below `10 ms` Free limit during auth and sync batches, verify bundle size far under `64 MiB` / Static Assets under `20,000` files, and document expected daily headroom.
  - **Production Environment Setup & Cross-Platform Install Verification:**
    - Configure Cloudflare production D1 database, Worker secrets (`ALLOWED_EMAIL`, session secret, Google OAuth credentials, Drive token encryption key), and verify zero secrets exist in repo history.
    - Configure Google Cloud Console OAuth consent screen (**"In Production"**, unverified personal app, confirm exact non-sensitive badge on `drive.file`, authorized JS origins & redirect URIs pointing strictly to production domain).
    - Install the live PWA on **Android Chrome** (App Drawer, splash screen, standalone navigation, offline airplane-mode test) and **Windows Edge/Chrome** (standalone window, Start Menu/Taskbar pin, keyboard shortcuts, offline test), and verify seamless SW auto-update across a live minor version bump.
  - **Complete Disaster-Recovery Verification Drill:**
    - **Layer 1 (Live Cloud Sync):** Clear browser storage / install on second clean browser profile → sign in → confirm 100% automatic restoration (Journey 6) + exact accounting parity across historical months.
    - **Layer 1b (D1 Time Travel):** Document and dry-verify Cloudflare D1 7-day Time Travel CLI/dashboard restore command awareness (plus safe non-destructive verification note).
    - **Layer 2 (Google Drive Snapshot):** Execute real 1-tap encrypted Drive backup → confirm visible file in `FinPulse Backups` → restore on wiped test profile → confirm exact parity.
    - **Layer 3 (Manual JSON + CSV):** Export encrypted & unencrypted JSON + full CSV → open CSV in Windows Excel (verify Bengali renders cleanly with zero formula injection) → run Full Replace restore on wiped test profile & Merge restore with a delta record → confirm exact parity.
    - **PIN Recovery Drill:** Forget PIN → recover online via Google re-auth → confirm unsynced local test entry survives untouched.
  - **Production Operations Runbook (Concise Project Doc):** Document secret rotation steps, annual/periodic backup hygiene, free-tier monitoring pointers, and clean disaster-recovery instructions without embedding any real secret values.
- **Accounting, Data & Integration Contracts:**
  - Zero discrepancies between pre-drill and post-restore On-Budget Balance, Safe to Spend, Liquid Savings, Investments, Total Wealth, Receivables, Payables, and multi-month Analytics totals across all 3 recovery layers.
  - Every CI check, CodeQL scan, and E2E test runs deterministically without flaky sleeps or dependence on live Google servers in PR CI (real Google OAuth/Drive exercised in the controlled production DR drill).
- **Cross-Phase Compatibility & Non-Conflict Rules:**
  - Do not weaken strict TypeScript, ESLint, Zod validation, or fail-closed auth checks to make CI pass.
  - Ensure any test fixtures/mocks remain strictly excluded from the production client and Worker bundles.
- **Verification & Definition of Done (DoD):**
  - Public GitHub repository shows green CI (lint, type-check, unit/accounting, sync/D1, Playwright E2E, CodeQL), Dependabot enabled, branch protection active, zero secret-scanning alerts.
  - Production Cloudflare Worker + D1 live at **\$0.00/mo**, no credit card billed, healthy `/api/health`, verified SW/manifest headers & popup OAuth working cleanly.
  - Performance & offline budgets met (`< 50ms` local CRUD/search, `< 1.5s` offline launch, `< 10ms` Worker CPU, indexed D1 pulls).
  - Android & Windows PWA installs, live auto-update, and all 3 Backup/Disaster-Recovery drills + PIN recovery drill signed off with exact paisa parity.

---

## 4. PRD Requirement-to-Phase Traceability Matrix

| PRD Reference | Requirement / Journey | Owning Phase(s) |
| :--- | :--- | :--- |
| §2.1 | Installable Android + Windows PWA, automatic updates | Phases 0, 2, 13 |
| §2.2 | Single-user allowlist Google login, offline session survival | Phases 2, 11, 12, 13 |
| §2.3 | Auto background sync, conflict safety, 4-state indicator | Phases 2, 4, 13 |
| Module 1 | 2-Level Categories, roles, pin, cap, archival, reallocation | Phases 1, 3, 5 |
| Module 2 | Multi-Wallet, On/Off-Budget, Savings/Investment, Balance Adj, Net Worth | Phases 1, 3, 5, 7 |
| Module 3 | 4-direction transfer matrix, transfer fee cascade, cap reallocation | Phases 3, 5, 6 |
| Module 4 | Quick-Add `+`, presets, safe calculator, Mini-Log, templates, splits, `#tags` | Phases 1, 3, 6, 9 |
| Module 5 | Dual-layer savings, Opening Savings, withdrawal transparency, ledger, Sinking Funds, Runway | Phases 3, 5, 9 |
| Module 6 | Monthly cycle, automatic rollover, reset vs carry, backdated recompute | Phases 1, 3, 5, 8 |
| Module 7 | Dual monthly goals, tiered alerts, Overspend Neutralization, Streaks | Phases 3, 8, 9, 10 |
| Module 8 | Guided 3-step Month-End / Month-Start Review Ritual | Phase 8 (surfaced in Phase 9) |
| Module 9 | Home Dashboard Bento (mobile + desktop), breakdown, wallet pills, strips | Phase 9 |
| Module 10 | General Income, Tuition Students, Board, Mark Paid, dynamic status | Phases 3, 7, 8, 9 |
| Module 11 | Receivables & Payables, Old Due, partial repayment, Off-Budget Savings rules, Settled | Phases 3, 7 |
| Module 12 | Recurring bills, 4 frequencies, Reserve vs Auto-Deduct, dedup, Skip/Pause | Phases 1, 3, 4, 8 |
| Module 13 | Offline Chart.js analytics, drill-down, Waste Detector, Micro-Leakage, 6M/1Y | Phases 3, 10 |
| Module 14 | Date-grouped History, instant search, multi-facet filters, 5s Undo, CSV | Phase 6 (full CSV in Phase 11) |
| Module 15 | 3-Layer Backup, 30-Day Trash, Privacy Mask, PIN lock, Passphrase, In-App Reminders | Phases 2, 8, 10, 11, 12, 13 |
| Formulas 1–6 | Exact accounting math, zero floating-point drift | Phases 1, 3 (tested end-to-end in 5–13) |
| Journeys 1–6 | Onboarding, Offline Logging, Tuition+Savings, Neutralization, Loan Repayment, DR | J1: P5 · J2: P6 · J3: P7 · J4: P8 · J5: P7 · J6: P4 & P13 |
| §6 & §7 | Mobile/Desktop nav, shortcuts, themes, `<50ms`, `<1.5s`, \$0.00 permanent | Phases 0, 2, 6, 9, 10, 13 |
