# Product Requirements Document (PRD) — Version 1.1

## Project: Personal Expense, Budget & Savings Tracker (Working Title: *FinPulse*)

**Document Version:** 1.1 (Pure Product & Business Specification)  
**Target Release:** Version 1.0 (Personal Production Release)  
**Platforms:** Android (Mobile) & Windows (Desktop)  
**Operating Cost Constraint:** Strictly **$0.00 / month**  
**Primary Currency:** BDT (`৳`), configurable in Settings

---

## 1. Executive Summary & Product Vision

### 1.1 Problem Statement
Managing personal finances across multiple wallets (cash, mobile financial services like bKash/Nagad, bank accounts, and separate savings) while juggling irregular/tuition income, daily micro-expenses (e.g., multiple transport rides per day), informal lending (receivables), and strict monthly spending limits is error-prone. Existing apps either lock essential features behind paid subscriptions, fail to work reliably offline, mix savings with spendable cash, or lack accountability mechanisms when a user overspends in a given month.

### 1.2 Product Vision
Build a **zero-cost, offline-first, cross-device (Android + Windows Desktop) personal finance application** designed for a single power user. The app must feel instantaneous, enforce clean accounting separation between **On-Budget (Spendable)** and **Off-Budget (Savings/Investments)** money, provide an **Overspend Neutralization Engine** for month-to-month budget discipline, and guarantee zero data loss through a **3-Layer Backup Strategy**.

### 1.3 Core Design Principles
1. **Offline-First, Seamlessly Synced:** Every view, entry, calculation, and chart works fully offline. When internet is available, data syncs automatically across Phone and Desktop in the background.
2. **Strict Cashflow Integrity:** Internal transfers, lending/repayments, and monthly rollovers must never artificially inflate "Income" or "Expense" analytics.
3. **2-Second Daily Logging:** Frequent micro-expenses (like Transport or Food) must be loggable in 1–2 taps directly from the Home Screen.
4. **Zero-Cost Sustainability:** The app must run completely free of recurring subscription or hosting costs.

---

## 2. Platform Experience, Access & Sync Behavior

### 2.1 Cross-Platform App Experience
* **Installable App:** Installs directly onto both **Android** (App Drawer, full-screen splash, native-like navigation) and **Windows Desktop** (standalone window without browser clutter, Start Menu & Taskbar pinning) without needing app stores.
* **Automatic Updates:** New updates apply automatically when online without manually downloading installer files.

### 2.2 Single-User Private Access
* **Private Login:** Secured via personal Google sign-in, strictly restricted to a single authorized email address. Any other account is automatically blocked.
* **Offline Access Resilience:** If the login session expires while offline, the app **never locks the user out**. The user can continue viewing and logging transactions locally, and is prompted to sign in again only when syncing to the cloud.

### 2.3 Cross-Device Sync Expectations
* **Automatic Background Sync:** Changes made on one device automatically appear on the other device when internet is available (on app launch, returning to the app, or shortly after saving an entry), plus a manual **"Sync Now"** button.
* **Conflict Safety:** Simultaneous offline edits across Phone and Desktop are resolved cleanly without data corruption or duplicate records.
* **Clear Sync Indicator:** A persistent status badge in the top bar shows one of four states:
  * `Synced` (Green)
  * `Syncing...` (In progress)
  * `Offline • X pending` (Amber)
  * `Sync Error — Tap to Retry` (Red)

---

## 3. Detailed Functional Specifications

### Module 1: 2-Level Category & Sub-Category System
* **Hierarchy:** Create unlimited **Parent Categories** (e.g., *General*, *Investment & Savings*, *Bills*) and unlimited **Sub-Categories** under each parent (e.g., *Food*, *Transport*, *Savings*, *Mutual Funds*).
* **Category Role:** Each Parent Category is classified as `Expense`, `Income`, or `Savings/Investment` for automated reporting.
* **Customization:** Custom icon/emoji, color, drag-to-reorder, and **Pin to Home** toggle for frequent daily categories.
* **Optional Monthly Cap:** Any Sub-Category can have an optional monthly spending limit (e.g., *Food: ৳8,000*).
* **Safe Archival:** Deleting a category that already has past transactions archives it (hiding it from new entry dropdowns while keeping historical reports intact).

### Module 2: Multi-Wallet System & On-Budget / Off-Budget Control
* **Unlimited Wallets:** Create custom wallets (e.g., *মানিব্যাগ / Cash*, *bKash*, *Nagad*, *Bank*, *Savings Wallet*).
* **On-Budget vs. Off-Budget Control:**
  * **On-Budget:** Included in the Home Screen's **Available Spendable Balance**.
  * **Off-Budget:** Completely excluded and hidden from the Home Screen spendable total; accessible inside the **Wallets / Savings** tab.
* **Savings Designation:** Mark Off-Budget wallets as Savings containers so transfers into them automatically update **This Month's Savings** and **All-Time Total Savings**.
* **Default Wallet:** Designate one wallet as Default for 1-tap daily expense logging.
* **Quick Balance Reconciliation:** If physical cash differs from the app's recorded balance, the user enters the *actual counted amount*, and the app automatically creates a `Balance Adjustment` entry for the difference.
* **Wallets Tab Summary:** Displays three distinct cards: *On-Budget Total*, *Off-Budget Total*, and *Total Net Worth* (with an optional toggle to include Receivables).

### Module 3: Money Flow & Transfer Engine
Every movement of money between wallets follows strict accounting rules:

| Transfer Direction | Wallet Balances | Home Screen (On-Budget Total) | Monthly Savings |
| :--- | :--- | :--- | :--- |
| **On-Budget $\to$ On-Budget** *(Cash $\to$ bKash)* | Source decreases, Target increases | **Unchanged** | Unchanged |
| **On-Budget $\to$ Off-Budget (Savings)** *(Cash $\to$ Savings)* | Source decreases, Savings increases | **Decreases** | **Increases** |
| **Off-Budget (Savings) $\to$ On-Budget** *(Savings $\to$ Cash)* | Savings decreases, Target increases | **Increases** | **Decreases (Withdrawal)** |
| **Off-Budget $\to$ Off-Budget** *(Savings $\to$ Investment)* | Source decreases, Target increases | **Unchanged** | Unchanged |

* **Optional Transfer Fee:** Log transaction fees (e.g., bKash cash-out or send-money charges) inline during a transfer. The fee is automatically recorded as a linked `Expense` under a *Fees/Charges* category.
* **Category Budget Reallocation:** Shift unused monthly budget caps from one sub-category to another (e.g., move ৳500 cap from *Food* to *Transport*) without affecting wallet balances.

### Module 4: Quick Daily Expense Logging & Templates
* **Direct `+` Quick-Add:** Every pinned daily sub-category on the Home Screen (e.g., *Transport*, *Food*) shows a **`+` button** alongside **Today's Running Total** (e.g., `Transport • Today: ৳110`).
* **Multi-Entry Support:** Logging 3 separate transport rides in a day creates 3 timestamped entries, updates Today's Running Total immediately, and adds to the monthly total.
* **One-Tap Amount Presets:** Configurable quick chips (e.g., `+৳20`, `+৳30`, `+৳50`, `+৳100`) inside the quick-add sheet.
* **Inline Calculator Input:** Typing `20+35+15` in the amount field evaluates automatically to `70`.
* **Today's Mini-Log:** Tapping Today's Total expands a quick list of today's entries for that category with 1-tap Edit/Delete.
* **1-Tap Quick Templates:** Save frequent full combinations (e.g., *"Varsity Rickshaw — ৳30 — Transport — মানিব্যাগ — Essential"*) and log them with a single tap.
* **Split Transactions:** Split a single wallet payment (e.g., ৳800 supermarket bill) across multiple sub-categories (e.g., ৳500 *Food* + ৳300 *Personal Care*) under one receipt.
* **Custom Event Tags:** Optional `#tags` (e.g., `#cox-bazar`, `#eid-2026`, `#medical`) alongside `Essential` / `Want` classification.

### Module 5: Savings Engine & Sinking Funds
* **Dual-Layer Tracking:**
  1. **This Month's Savings:** Net money moved into Savings wallets during the active calendar month (displayed on the Home Dashboard).
  2. **All-Time Total Savings:** Combined current balance of all Savings wallets (reflecting opening savings + cumulative net savings across all months).
* **Opening Savings Balance:** Set existing savings during initial setup (e.g., ৳47,000) directly as the opening balance of Savings wallets so pre-existing savings count toward Total Savings without distorting the first month's savings rate.
* **Withdrawal Transparency:** If a user saves ৳3,000 in January and withdraws ৳1,000 for an emergency, the app clearly shows *Saved: ৳3,000*, *Withdrawn: ৳1,000*, and *Net Savings: ৳2,000*.
* **Month-by-Month Savings Ledger:** Dedicated view listing exact net savings achieved in every historical month.
* **Savings Goals (Sinking Funds):** Allocate portions of Total Savings into named virtual pots (e.g., *Emergency Fund: ৳30,000*, *Laptop Fund: ৳50,000*) with target dates, progress bars, and monthly required contribution indicators.
* **Emergency Fund Runway:** Automatically calculates how many months of average `Essential` expenses Total Savings can cover.

### Module 6: Monthly Cycle & Automatic Balance Rollover
* **Continuous On-Budget Balances:** At the start of every new month (1st at 00:00), the closing balance of every `On-Budget` wallet automatically carries forward as the **Opening Rollover Balance** for the new month.
* **What Resets vs. What Carries Over:**
  * **Resets to ৳0 on the 1st:** Monthly Income, Monthly Expense, Monthly Savings, Monthly Spending Limit progress.
  * **Carries Over Continuously:** All Wallet Balances (On-Budget & Off-Budget), Total Savings, Receivables/Payables.
* **No Income Double-Counting:** Carried-forward rollover money increases the new month's *Available Balance* but is strictly excluded from the new month's *New Income* metric.
* **Backdated Entry Auto-Recalculation:** Adding or editing a forgotten transaction from a previous month automatically recalculates that month's closing balance and all subsequent months' opening rollovers.

### Module 7: Monthly Goals, Red Alerts & Overspend Neutralization Engine
* **Dual Monthly Goals:** Set a **Max Spending Limit** (e.g., ৳500) and a **Monthly Savings Target** (e.g., ৳3,000) per month.
* **Tiered Alerting:**
  * **80%–99% of Limit:** Yellow Early-Warning badge + *Safe Daily Spend* indicator.
  * **$>100\%$ of Limit:** Prominent **Red Alert** banner on Home Screen & Goals card showing exact overspend amount (e.g., *"Overspent by ৳100"*).
* **Next-Month Overspend Neutralization Workflow:**
  * When setting a new spending limit (e.g., ৳500) for Month $M+1$, if Month $M$ ended with an overspend (e.g., ৳100), the app presents an interactive **Neutralization Prompt**:
    * **Option 1 — Neutralize Full (Adjust):** Month $M+1$ Effective Limit becomes `৳400` ($500 - 100$). Month $M$ retains its actual spend (৳600) and displays the badge: `Overspent ৳100 • Neutralized in [Next Month]`.
    * **Option 2 — Partial Neutralize:** Absorb only part of the deficit (e.g., ৳50) to keep the new month realistic.
    * **Option 3 — Fresh Start:** Month $M+1$ Effective Limit remains `৳500`. Month $M$ displays: `Overspent ৳100 • Unadjusted`.
  * Users can change their Neutralization choice later, and backdated edits to Month $M$ dynamically recalculate the deficit.
* **Budget Streak Counter:** Tracks consecutive months stayed within spending limits or meeting savings goals.

### Module 8: Guided Month-End / Month-Start Review Ritual
On the 1st of a new month (or triggered manually), a dismissible 3-step review card guides the user in under 60 seconds:
1. **Rollover & Sweep:** Shows leftover On-Budget balance per wallet with an optional 1-tap **"Sweep Leftover to Savings"** button.
2. **Overspend Neutralization:** Triggers the Neutralization Prompt if the prior month had a Red Alert.
3. **Unpaid Items Check:** Lists any unpaid fixed bills or pending student tuitions from the previous month.

### Module 9: Home Screen Dashboard
Designed for instant clarity on both Mobile (single-column) and Desktop (multi-column bento grid):
* **Top Bar:** Month Switcher (`< Dec 2026 >`), Sync Status Badge, Privacy Mask Toggle (`👁️` hides all monetary figures as `****`), and Quick Search icon.
* **Hero Card:**
  * **Available On-Budget Balance** (tap for transparent breakdown: *Rollover + Income − Expense − Transfers to Off-Budget − Net Lending*).
  * **Safe to Spend** subtitle (`On-Budget Balance − Remaining Unpaid Fixed Bills`).
  * **On-Budget Wallet Pills** (`মানিব্যাগ: ৳300` | `বিকাশ: ৳200`).
  * Direct **`+ Add Money`** and **`⇄ Transfer`** action buttons.
* **Monthly Pulse Row:**
  * **This Month's Savings Card** (with optional toggle in Settings to show/hide All-Time Total Savings).
  * **Spending Limit & Burn Rate Card** (Progress bar, Red/Yellow alert status, and *Safe Daily Spend*).
* **Today's Quick-Add Grid:** Pinned daily categories with Today's Running Total and `+` buttons, plus 1-Tap Quick Templates strip.
* **Upcoming Bills & Tuition Strip:** Highlights fixed bills due within 3 days or overdue, and pending tuition payments.

### Module 10: Income & Student-Wise Tuition Tracker
* **General Income Logging:** Log any income source directly into any wallet.
* **Tuition Student Profiles:** Store student name, monthly fee, expected salary day, and default receiving wallet.
* **Monthly Tuition Board:** Lists all active students for the selected month with status badges: `PAID`, `PARTIAL`, or `UNPAID`.
* **1-Tap "Mark Paid":** Opens a pre-filled confirmation sheet to select the destination wallet (Cash/bKash) and log full or partial payment, automatically creating a linked `Income` transaction.
* **Expected vs. Received Summary:** Displays total expected tuition income vs. actual received amount for the month.

### Module 11: Receivables & Payables Ledger (Lending & Borrowing)
* **Total Receivable Card:** Displays aggregate money owed to the user across all contacts.
* **Person-Wise Ledger:** Individual profiles showing current outstanding balance, optional due date, and full chronological lending/repayment history.
* **Add More Lending (`+`):** Add new loans to an existing person's balance with two modes:
  * **Deduct from Wallet:** Deducts lent money from the chosen wallet in real time.
  * **Record as Old/Existing Due:** Records pre-app loans without deducting from current wallet balances.
* **Partial & Full Repayment with Destination Wallet:** When a person repays part or all of a loan (e.g., ৳3,000 out of ৳5,000), their balance drops to ৳2,000 and the user selects exactly where the money goes (*Cash*, *bKash*, or directly into *Off-Budget Savings*).
  * *Accounting Rule:* If repaid directly into an *Off-Budget Savings* wallet, it increases **All-Time Total Savings** without inflating Monthly Income; users can optionally toggle whether direct loan repayments to savings count toward **This Month's Savings** (default: excluded from monthly savings rate so savings rate reflects true income saved).
* **Cashflow Isolation:** Lending and repayments are excluded from monthly Expense/Income analytics so true spending and earning remain accurate.
* **Settled Archive & Payables Tab:** Contacts with `৳0` balance move to *Settled* (resumable anytime). A secondary **Payables ("I Owe")** tab tracks money the user has borrowed using the exact same partial-repayment and wallet-selection workflow.

### Module 12: Recurring & Fixed Expenses Manager
* **Bill Profiles:** Configure fixed expenses (Rent/Mess, Wi-Fi, Mobile Recharge, Subscriptions) with title, estimated amount, category, default wallet, frequency (`Weekly`, `Monthly`, `Quarterly`, `Yearly`), and due day.
* **Dual Processing Modes (Per Rule):**
  1. **Budget Reserve + 1-Tap "Mark Paid" (Default):** Reserves the amount in `Safe to Spend` from Day 1 of the month, but only deducts from the actual wallet when the user taps **Mark Paid** (allowing variable amount edits, e.g., electricity bill).
  2. **Auto-Deduct on Due Date (Optional):** Automatically creates the expense transaction on the due date (with Undo/Edit support) and guarantees a bill is never double-charged across multiple devices.
* **Skip/Pause Month:** Skip a single cycle (e.g., vacation month) without deleting the recurring rule.

### Module 13: Monthly Analytics, Charts & Money Waste Detector
All visualizations work **100% offline** and update dynamically via the Month Switcher:
* **Monthly KPI Strip:** Opening Rollover, Total Income, Total Expense, Net Savings & Savings Rate %, Closing On-Budget Balance.
* **Core Monthly Charts:**
  1. **Category Breakdown (Donut Chart):** Tap any parent slice to drill down into its Sub-Categories.
  2. **Daily Spending Trend (Bar/Area Chart):** Day 1–31 spending with a **dashed Daily Average / Limit Reference Line**; spike days highlight automatically.
  3. **Income vs. Expense vs. Savings (Grouped Bar Chart).**
  4. **Wallet-Wise Spending (Horizontal Bar Chart).**
* **Goal & Neutralization Visuals:** Multi-month bar charts color-code months as **Green** (`On Track`), **Red** (`Over Budget — Unadjusted`), or **Blue/Amber Balance Icon** (`Overspent — Neutralized in Next Month`).
* **Money Waste & Leakage Detector:**
  * **Essential vs. Want Split:** Visualizes exact amount and percentage spent on non-essential wants.
  * **Small Frequent Expense Sum ("Micro-Leakage"):** Aggregates small discretionary purchases (e.g., transactions $\le$ ৳50) to expose hidden monthly leaks.
  * **Recurring Overspend Callout:** Flags sub-categories that exceeded their cap for 2+ consecutive months.
  * **Top 5 Biggest Expenses** & **Month-over-Month (MoM) Comparison Badges** (e.g., *"Spending 12% lower than last month"*).
* **Multi-Month / Yearly View (6M / 1Y Toggle):** Income vs. Expense trend line and **Cumulative Total Savings Growth Curve**.
* **Interactive Tap-to-Drill:** Tapping any chart bar or slice displays the exact underlying transactions below.

### Module 14: Transaction History, Date-Wise Ledger & Search/Filter
* **Date-Grouped Timeline:** Groups all entries by calendar date with daily headers showing that day's total spent and income.
* **Instant Offline Search:** Real-time filtering across notes, categories, wallets, person names, `#tags`, and amounts.
* **Multi-Facet Combinable Filters:** Date Range (Today, Week, Month, Last Month, Custom), Transaction Type, Category/Sub-Category, Wallet (On/Off-Budget), Tag (`Essential`/`Want` + `#tags`), and Min–Max Amount.
* **Live Filtered Summary Bar:** Displays real-time totals (*Count, Total Outflow, Total Inflow, Average*) for the active filter set.
* **Quick Actions:** Tap to edit, swipe/button to delete with a **5-second Undo Toast**, and 1-tap **Export Filtered View to CSV**.

### Module 15: 3-Layer Backup, Recovery, Privacy & Smart Reminders
* **Layer 1 — Live Cloud Sync (Primary):** Automatic cloud sync. If the phone is reset or lost, signing in on any device restores all synced data automatically.
* **Layer 2 — Google Drive Snapshot (Secondary):** 1-tap **"Backup to Drive Now"** saves a complete backup snapshot to the user's personal Google Drive (with optional weekly reminder) and allows 1-tap restore.
* **Layer 3 — Manual Portable Files (Tertiary):**
  * **Full Backup Export/Import:** Supports **Merge** (adds missing records) or **Full Replace** (with double-confirmation).
  * **CSV Export:** Spreadsheet-ready transaction export for Excel / Google Sheets.
* **30-Day Recycle Bin (Trash):** Deleted transactions remain recoverable for 30 days before permanent removal.
* **Privacy & Security:**
  * **Privacy Mask (`👁️`):** One-tap blur/mask of all amounts.
  * **Optional Local PIN Lock:** 4–6 digit PIN with configurable auto-lock timeout.
  * **Optional Backup Passphrase:** Protect Drive/local backup files with a user-defined passphrase.
* **Smart Local Reminders *(v1.1 Addition)*:** Optional, customizable reminders for (1) a nightly daily-logging check-in (e.g., 10:00 PM if no expense was logged today), (2) upcoming fixed bill due dates, and (3) expected tuition salary dates.

---

## 4. Mathematical Formulas & Accounting Invariants

To guarantee zero discrepancies across devices, all calculations must adhere to these exact formulas:

1. **Current On-Budget Balance (Month $M$):**
   $$
   \text{OnBudgetBalance}_M = \text{Rollover}_{M-1} + \text{Income}_M - \text{Expense}_M - \text{NetTransfersToOffBudget}_M - \text{NetLendingOutflow}_M
   $$
2. **Safe to Spend (Month $M$):**
   $$
   \text{SafeToSpend}_M = \text{OnBudgetBalance}_M - \sum \text{UnpaidReservedFixedBills}_M
   $$
3. **Effective Monthly Spending Limit (Month $M$):**
   $$
   \text{EffectiveLimit}_M = \max\left(0,\; \text{BaseLimit}_M - \text{CarriedOverspend}_{M-1}\right)
   $$
4. **Safe Daily Spend (Remaining Days $D_{\text{rem}} \ge 1$):**
   $$
   \text{SafeDailySpend} = \frac{\max\left(0,\; \text{EffectiveLimit}_M - \text{Expense}_M\right)}{D_{\text{rem}}}
   $$
5. **Net Monthly Savings & Savings Rate:**
   $$
   \text{NetSavings}_M = \text{TransfersToSavings}_M - \text{WithdrawalsFromSavings}_M
   $$
   $$
   \text{SavingsRate}_M = \begin{cases} \frac{\text{NetSavings}_M}{\text{Income}_M} \times 100 & \text{if } \text{Income}_M > 0 \\ 0\% & \text{otherwise} \end{cases}
   $$
6. **Emergency Fund Runway (Months):**
   $$
   \text{RunwayMonths} = \frac{\text{AllTimeTotalSavings}}{\text{AvgMonthlyEssentialExpense}_{3M}}
   $$

---

## 5. End-to-End User Journeys & Workflows

### Journey 1: First-Time Onboarding
1. User opens the app on Android or Windows and installs it to their device.
2. Signs in with their authorized Google account.
3. Completes a 4-step quick setup:
   * Set Opening Balances for initial wallets (e.g., *মানিব্যাগ: ৳300 [On-Budget]*, *bKash: ৳200 [On-Budget]*, *Savings Wallet: ৳47,000 [Off-Budget, Savings]*).
   * Confirm or customize starter 2-level categories (*General $\to$ Food, Transport*; *Investment & Savings $\to$ Savings*).
   * Set current month's Max Spending Limit and Savings Target.
   * Optionally add existing Tuition Students or Old Receivables.
4. Setup saves immediately and syncs to the cloud in the background.

### Journey 2: 2-Second Offline Daily Transport Entry
1. User is on a rickshaw with no mobile data and opens the app (launches instantly offline).
2. On the Home Screen, taps `+` next to **Transport** (`Today: ৳30`).
3. Taps the `+৳20` preset chip (Default Wallet *মানিব্যাগ* is pre-selected) and taps **Save**.
4. `Transport` immediately updates to `Today: ৳50`, *মানিব্যাগ* drops by ৳20, and the top bar shows `Offline • 1 pending`.
5. Later at home on Wi-Fi, the app auto-syncs. Opening the Windows Desktop app reflects the update within ~1 second.

### Journey 3: Receiving Tuition & Moving Money to Savings
1. User receives ৳5,000 tuition fee in cash. Taps **Mark Paid** on the student's card (or `+ Add Money` on Home Screen) $\to$ selects *মানিব্যাগ*.
2. Home Screen On-Budget Balance increases by ৳5,000.
3. User taps **Transfer** $\to$ From: *মানিব্যাগ* $\to$ To: *Savings Wallet (Off-Budget)* $\to$ Amount: ৳3,000.
4. *মানিব্যাগ* drops by ৳3,000, Home Screen On-Budget Balance drops by ৳3,000, **This Month's Savings** increases by ৳3,000, and **All-Time Total Savings** updates to ৳50,000.

### Journey 4: Overspend Red Alert & Next-Month Neutralization
1. In January, user sets Max Spending Limit = ৳500. Total January spending reaches ৳600. Red Alert triggers: `Overspent by ৳100`.
2. On February 1st, user opens the app and sets February's base limit = ৳500.
3. Neutralization Prompt appears: *"You overspent by ৳100 in January. Deduct it from February's ৳500 budget?"*
4. User selects **Neutralize (Adjust)**. February's Effective Limit becomes ৳400. Navigating back to January's Analytics shows `৳600 Spent • ৳100 Neutralized in Feb`.

### Journey 5: Partial Loan Repayment into Savings
1. User opens **Receivables**, selects "Rahim" (owes ৳5,000), and taps **Receive Payment**.
2. Enters ৳3,000 and selects Destination Wallet: *Savings Wallet (Off-Budget)*.
3. Rahim's balance updates to ৳2,000; *Savings Wallet* increases by ৳3,000; Home Screen On-Budget Balance remains untouched; Monthly Income analytics remain untouched.

### Journey 6: Phone Reset / Disaster Recovery
1. User factory-resets their Android phone.
2. Reinstalls the app and signs in with their authorized Google account.
3. All wallets, historical months, charts, goals, and receivables are automatically restored from the cloud within seconds (with Google Drive backup as a secondary fallback).

---

## 6. UI/UX, Navigation & Responsive Design

* **Mobile Navigation (Bottom Tab Bar — 5 Tabs):**
  1. `Home` (Dashboard & Quick-Add)
  2. `History` (Date-grouped Ledger & Search)
  3. `Analytics` (Charts, Goals & Waste Insights)
  4. `Wallets` (On/Off-Budget, Savings Pots, Receivables & Tuition)
  5. `More / Settings` (Categories, Recurring Bills, Backup, Reminders, PIN Lock)
* **Windows Desktop Layout:** Collapsible Left Sidebar with persistent top bar, 2–3 column responsive bento grids for Dashboard and Analytics, and side-drawer modals for fast data entry.
* **Desktop Keyboard Shortcuts:** `N` (New Expense), `I` (Add Income), `T` (Transfer), `/` (Focus Search), `P` (Toggle Privacy Mask), `Esc` (Close Modal).
* **Visual Language:** Clean dark/light mode support, high-contrast aligned numbers (`tabular-nums`), and semantic color coding (Emerald for Savings/On-Track, Amber for Warnings/Offline, Rose/Red for Overspend/Alerts).

---

## 7. Quality & Performance Expectations

* **Speed:** Creating, editing, or searching transactions locally should feel instantaneous (under 50ms); offline app launch under 1.5 seconds.
* **Reliability:** Zero data loss during sudden internet drops; duplicate charges or double entries must never occur when switching between Phone and Desktop.
* **Zero-Cost Operation:** All usage must stay comfortably within free-tier limits for a single user.