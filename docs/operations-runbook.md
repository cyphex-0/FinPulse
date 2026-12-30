# FinPulse — Production Operations & 3-Layer Disaster-Recovery Runbook

> **Public-Repository Rule:** Never commit real email addresses, OAuth Client IDs/Secrets, session signing keys, token encryption keys, API tokens, or real Cloudflare D1 database UUIDs into tracked files (`wrangler.jsonc` keeps the zeroed placeholder UUID `00000000-0000-0000-0000-000000000000`).

**Target Cost:** Strictly **$0.00 / month** permanent free tier (Cloudflare Workers + Static Assets + D1 + Google `drive.file` + public GitHub Actions/CodeQL/Dependabot).  
**CLI Baseline Verified:** Node.js `v24.21.0`, Wrangler `4.177.0` _(keep Wrangler on `@cloudflare/vite-plugin@~1.72.4`; do not migrate to `cf` 1.0 without an approved config migration)_.

---

## 1. GitHub Public-Repository Security & Branch Protection (One-Time UI Setup)

1. Push `main` to the **public** GitHub repository and verify **CI (`verify`, `e2e`)** and **CodeQL (`Analyze (javascript-typescript)`)** finish green.
2. **Code security** → `Settings → Code security`:
   - Enable **Secret scanning** and **Push protection**.
   - Enable **Dependabot alerts** and **Dependabot security updates** (`.github/dependabot.yml` already ignores `@cloudflare/vite-plugin >=2.0.0` and `typescript >=7.0.0`).
   - Confirm zero open secret-scanning alerts and CodeQL results appear under **Security → Code scanning**.
3. **Environment** → `Settings → Environments → New environment` → name it `production` (optionally enable _Required reviewers_).
4. **Repository Secrets** (`Settings → Secrets and variables → Actions → Secrets`):
   - `CLOUDFLARE_API_TOKEN` — account-owned token scoped narrowly to _Workers Scripts: Edit_ + _D1: Edit_ (never paste into chat or code).
   - `CLOUDFLARE_ACCOUNT_ID` — Cloudflare account ID.
   - `CLOUDFLARE_D1_DATABASE_ID` — UUID returned by `wrangler d1 create finpulse-prod`.
5. **Repository Variables** (`Settings → Secrets and variables → Actions → Variables` — non-secret):
   - `VITE_GOOGLE_CLIENT_ID` — public Google OAuth 2.0 Web Client ID.
   - `CLOUDFLARE_D1_DATABASE_NAME` — `finpulse-prod` (matches Step 2 below).
   - `PRODUCTION_URL` — e.g. `https://finpulse.<your-subdomain>.workers.dev` (or custom domain).
   - `CLOUDFLARE_DEPLOY_ENABLED` — leave unset until Step 4 passes; then set to `true` to auto-deploy green merges to `main`.
6. **Branch Protection** → `Settings → Rules → Rulesets` (or `Settings → Branches → Add branch protection rule`) for `main`:
   - Require a pull request before merging.
   - Require status checks to pass before merging: `verify`, `e2e`, and `Analyze (javascript-typescript)`.
   - Require branches to be up to date, and block force pushes & deletions.

---

## 2. Cloudflare Free-Tier Provisioning & Worker Secrets (CLI)

Run locally in PowerShell/terminal (never commit output containing real IDs or secrets):

```bash
# 1. Authenticate Wrangler (use an account-owned API token for granular CI access)
npx wrangler login

# 2. Create production D1 database near Asia/Dhaka — DO NOT pass --update-config
#    (keeps tracked wrangler.jsonc at its zeroed placeholder UUID)
npx wrangler d1 create finpulse-prod --location apac
```

Copy the returned `database_id` UUID strictly into GitHub Secret `CLOUDFLARE_D1_DATABASE_ID` (never edit `wrangler.jsonc`).

Generate strong random keys locally in memory (never write to disk/git):

```bash
# 32+ random bytes (base64) for SESSION_JWT_SECRET (run once)
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"

# 32 random bytes (base64 or 64-char hex) for DRIVE_TOKEN_ENCRYPTION_KEY (run once)
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Upload all 5 required Worker secrets via interactive prompt (`wrangler secret put` **deploys immediately** once the Worker exists; stage changes with `wrangler versions secret` if needed):

```bash
npx wrangler secret put ALLOWED_EMAIL --name finpulse
npx wrangler secret put SESSION_JWT_SECRET --name finpulse
npx wrangler secret put GOOGLE_CLIENT_ID --name finpulse
npx wrangler secret put GOOGLE_CLIENT_SECRET --name finpulse
npx wrangler secret put DRIVE_TOKEN_ENCRYPTION_KEY --name finpulse
```

---

## 3. Google Cloud Console OAuth Setup (`drive.file` + Production Mode)

1. Create/select a Google Cloud project (no billing card required for OAuth + Drive API).
2. Enable **Google Drive API**.
3. **OAuth consent screen / Google Auth Platform**:
   - User Type: **External**.
   - Scopes: add **`https://www.googleapis.com/auth/drive.file`** only (verify it displays as a **Non-sensitive** scope badge).
   - **Publishing status:** click **Publish App → In Production** _(unverified personal app)_. This avoids the 7-day Testing-mode refresh-token expiration. Note: unverified personal apps support up to **100 lifetime unique users** and **100 live refresh tokens per Google Account per client ID** — FinPulse avoids unnecessary repeated `prompt=consent`, preserving huge headroom.
4. **Credentials → OAuth 2.0 Client ID (Web application)**:
   - **Authorized JavaScript origins:** `https://<your-prod-domain>` (exact origin, no trailing slash; add `http://localhost:5173` only if testing locally).
   - **Authorized redirect URIs:** `https://<your-prod-domain>/api/drive/oauth/callback` (required for the popup-blocked redirect fallback).
5. Copy **Client ID** to `VITE_GOOGLE_CLIENT_ID` (GitHub Variable) and `GOOGLE_CLIENT_ID` (Worker secret); copy **Client Secret** strictly to `GOOGLE_CLIENT_SECRET` (Worker secret).

---

## 4. First Production Deploy & Live Smoke Verification

1. Run `.github/workflows/deploy.yml` manually via **Actions → Deploy Production → Run workflow** (`workflow_dispatch`).
   - Internally runs `npm run db:pragmas:check`, builds `dist/`, audits bundle/headers/observability, injects `CLOUDFLARE_D1_DATABASE_ID` strictly into the built artifact `dist/finpulse/wrangler.json`, executes `npx wrangler d1 migrations apply "$CLOUDFLARE_D1_DATABASE_NAME" --config dist/finpulse/wrangler.json --remote -y` (idempotent), deploys via `npx wrangler deploy --config dist/finpulse/wrangler.json`, and verifies `/api/health`, `/api/auth/me` (`401`), `/sw.js`, `/manifest.webmanifest`, `/theme-init.js`, and CSP/no-COOP headers.
2. Confirm the workflow finishes green, then set GitHub Variable `CLOUDFLARE_DEPLOY_ENABLED=true`.
3. Optional local re-verification (zero secrets required): `npm run smoke:prod https://<your-prod-domain>`.
4. **DevTools Lighthouse Audit (manual in Chrome/Edge):** Open `https://<your-prod-domain>` in an Incognito/clean profile → DevTools **Lighthouse** (Mobile & Desktop) → confirm PWA installability, accessibility, contrast, and asset/performance scores.

---

## 5. Cross-Platform PWA Install & Live Auto-Update Verification

### Android Chrome

- [ ] Open `https://<your-prod-domain>` → tap **Install app** / _Add to Home screen_.
- [ ] Launch from App Drawer: confirm standalone full-screen window, icon, splash screen, 5-tab bottom bar (`Home`, `History`, `Analytics`, `Wallets`, `More`), and zero horizontal overflow.
- [ ] Enable **Airplane Mode** → force-close & reopen → confirm cold launch `< 1.5s`, log a local expense (`Offline • 1 pending`), disable Airplane Mode → confirm auto-sync reaches `Synced`.

### Windows Edge / Chrome

- [ ] Open `https://<your-prod-domain>` → click **Install FinPulse** in the address bar → pin to Start Menu & Taskbar.
- [ ] Verify desktop collapsible sidebar, bento grids, `N` / `I` / `T` / `/` / `P` / `Esc` shortcuts, and offline launch after disabling network in DevTools or disconnecting Wi-Fi.

### Live Service Worker Auto-Update Check

- [ ] Ship a harmless minor change to `main` (triggering `deploy.yml`).
- [ ] Keep the installed PWA open/reopen online → confirm the non-disruptive **`Update available`** toast appears (`Later` / `Reload`) without interrupting active form input.
- [ ] Click **Reload** → confirm new version loads cleanly with zero console/CSP errors.

---

## 6. 3-Layer Disaster-Recovery & Forgotten-PIN Drills

Record exact pre-drill totals before starting: **On-Budget Balance**, **Safe to Spend**, **Liquid Savings**, **Investments**, **Total Wealth**, **Receivables**, **Payables**, and prior-month **Analytics** KPIs.

- [ ] **Layer 1 — Live Cloud Sync (Journey 6):** Open a fresh browser profile (or cleared site data) → sign in with the authorized Google account → confirm **no** Onboarding Wizard appears and every wallet, history entry, goal, tuition board, receivable/payable, and historical month matches to the exact paisa.
- [ ] **Layer 1b — Cloudflare D1 7-Day Time Travel (Awareness & Non-Destructive Check):**
  - Free-tier D1 retains **7 days** of Point-in-Time Recovery (10 restores / 10 min per DB).
  - _Read-only info check (safe anytime):_
    ```bash
    npx wrangler d1 time-travel info finpulse-prod --timestamp 2026-12-30T00:00:00Z --json
    ```
  - _Emergency restore only (destructive on remote DB — do NOT run casually):_
    ```bash
    npx wrangler d1 time-travel restore finpulse-prod --bookmark <BOOKMARK>
    # or:
    npx wrangler d1 time-travel restore finpulse-prod --timestamp <RFC3339>
    ```
  - After a remote Time Travel rollback, existing clients automatically detect `resetRequired: true` on their next sync pull (`sinceSeq > snapshotSeq`) and re-pull from `cursor = 0` while preserving newer local rows (use **Layer 3 Full Replace** if you want a destructive local mirror).
- [ ] **Layer 2 — Google Drive Snapshot (`drive.file`):**
  - `More → Backups → Connect Google Drive` (verify popup stays inside standalone PWA; confirm `drive.file` non-sensitive consent).
  - Run 1-tap **Backup to Drive Now** (encrypted with a test passphrase) → confirm visible `FinPulse Backups` folder & snapshot file inside Google Drive web UI.
  - Restore that snapshot on a wiped test profile (decrypt + preview SHA-256 + Full Replace) → confirm exact paisa parity.
- [ ] **Layer 3 — Manual Portable JSON + Bengali Excel CSV:**
  - Export unencrypted JSON, passphrase-encrypted JSON (verify wrong passphrase is rejected), and **Export Full CSV**.
  - Open the CSV in **Windows Excel**: verify Bengali text (`মানিব্যাগ`, `বিকাশ`, `৳`) renders cleanly (UTF-8 BOM), any note starting with `=SUM(...)` displays literally as text (no formula execution), and negative amounts remain numeric.
  - Test **Merge** (add a delta record locally, merge older JSON → newer local edit survives) and 2-step **`REPLACE` Full Replace** on a wiped profile → confirm exact paisa parity.
- [ ] **Forgotten-PIN Online Recovery Drill:**
  - Enable a 4-digit PIN in `More → Security` → go offline → create 1 unsynced test expense → click **Lock Now**.
  - Confirm `Locked · FinPulse` title, blocked shortcuts, and wrong PIN rejected.
  - Reconnect online → click **Forgot PIN? Recover with Google** → verify Google sign-in clears the local PIN and the unsynced offline expense **survives untouched**, then syncs cleanly.

---

## 7. Secret Rotation, Periodic Hygiene & $0.00 Free-Tier Monitoring

| Secret                       | Rotation Impact                                                                                                    | Command                                                              |
| :--------------------------- | :----------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------- |
| `ALLOWED_EMAIL`              | Immediately invalidates all active sessions for the previous email.                                                | `npx wrangler secret put ALLOWED_EMAIL --name finpulse`              |
| `SESSION_JWT_SECRET`         | Immediately invalidates active session cookies (local offline workspace stays unlocked; re-auth prompts for sync). | `npx wrangler secret put SESSION_JWT_SECRET --name finpulse`         |
| `GOOGLE_CLIENT_ID`           | Update `VITE_GOOGLE_CLIENT_ID` variable & redeploy too.                                                            | `npx wrangler secret put GOOGLE_CLIENT_ID --name finpulse`           |
| `GOOGLE_CLIENT_SECRET`       | Required for Drive code exchange/refresh.                                                                          | `npx wrangler secret put GOOGLE_CLIENT_SECRET --name finpulse`       |
| `DRIVE_TOKEN_ENCRYPTION_KEY` | Old ciphertext in D1 fails decrypt cleanly (`drive_token_revoked`); click **Reconnect Google Drive** once.         | `npx wrangler secret put DRIVE_TOKEN_ENCRYPTION_KEY --name finpulse` |

- **Free-Tier Monitoring & Projected Single-User Headroom (`implementation_plan.md` §1.2):**

  | Metric                 | Free-Tier Cap                                   | Projected Heavy Day                      | Headroom              |
  | :--------------------- | :---------------------------------------------- | :--------------------------------------- | :-------------------- |
  | Workers Requests       | `100,000 / day` (Error 1027 resets `00:00 UTC`) | `~50–300 / day`                          | `> 300×`              |
  | Workers CPU Time       | `10 ms / HTTP request`                          | `~1–4 ms / request`                      | `2.5×–10×`            |
  | D1 Row Reads           | `5,000,000 / day` (indexed `(sync_seq, id)`)    | `~200–5,000 / day`                       | `> 1,000×`            |
  | D1 Row Writes          | `100,000 / day`                                 | `~20–200 / day`                          | `> 500×`              |
  | D1 Storage             | `5 GB` total (`500 MB / DB`)                    | `~5–50 MB` (10+ years)                   | `> 10×–100×`          |
  | Worker Bundle / Assets | `64 MiB` / `20,000` files (`25 MiB` max)        | `0.53 MiB` / `15` files (`1.17 MiB` max) | `> 120×` / `> 1,300×` |

  Check **Cloudflare Dashboard → Workers & Pages → `finpulse` → Observability → Logs / Traces** (`observability.enabled`, `logs.enabled`, `traces.enabled` active).

- **Backup Hygiene:** Honor the weekly in-app backup reminder (Drive + periodic local encrypted JSON export stored offline). Prune very old snapshots manually inside Drive `FinPulse Backups` if desired (`listSnapshotsInFolder` queries the latest 50 files).
