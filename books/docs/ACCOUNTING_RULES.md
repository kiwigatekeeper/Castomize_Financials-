# Accounting rules

How the app treats money, entries and the investor figures. If a rule changes, change it here in the same commit.

## Money

- Amounts are **never** JavaScript floats. In code they are `Money` values built on decimal.js; in storage and backups they are text such as `"1090.00"`.
- Rounding goes to the currency's minor units (ISO 4217): 2 for SGD/USD/EUR, 0 for JPY/KRW, 3 for KWD/BHD. The default mode is round half up.
- Splitting an amount uses the largest-remainder method, so the parts always add back to the total: 100.00 ÷ 3 = 33.34 / 33.33 / 33.33.
- **Excel boundary.** `.xlsx` files store numbers as binary floats. On import, each number is read back at 15 significant digits (Excel's own precision) and rounded to the cent. So `193564.77000000002` becomes `193564.77`.
- Charts receive ordinary numbers for drawing only. No figure shown in a table or used in a calculation comes from a chart.

## Double entry

- One financial event = one journal with at least two lines.
- Each line holds a signed amount in S$: debit positive, credit negative. **A journal must add up to exactly 0**, or it is refused.
- Posted journals are never edited or deleted. A correction is an exact **reversal** (same date, every line negated) plus a new journal.
- Journal numbers are sequential with no gaps. A unique index in the local database stops two journals ever sharing a number.
- **Fingerprints.** Each posted journal stores the SHA-256 of its contents and of the previous journal's fingerprint. If anyone edits a posted journal directly in the browser's storage, Health shows it.
- **Lock date.** Nothing can be posted on or before the lock date (Data → Settings).

## Opening balances

- The ledger starts the day after the last balance sheet (e.g. balances at 31 Dec 2025 → ledger starts 1 Jan 2026).
- Each balance-sheet line maps to one account; every mapping can be changed before posting. Assets become debits; liabilities and equity become credits. An equity deficit (accumulated losses) therefore becomes a debit.
- If the balance sheet does not balance, the gap goes to **Historical adjustment** with a warning.
- Two known limits are shown on screen:
  - Plant and equipment comes in at net book value; the fixed asset register is needed to split cost and depreciation.
  - USD balances come in at their S$ amount; the USD amount and rate are needed for later revaluation.

## Posting rules (from the build spec)

| Event | Debit | Credit | Status |
|---|---|---|---|
| Opening balances | each asset | each liability and equity line | ✅ built |
| Reversal of a journal | original credits | original debits | ✅ built |
| Sales invoice approved | Accounts receivable | Revenue (net), GST payable | planned |
| Customer payment | Bank | Accounts receivable | planned |
| Bill approved | Expense / asset (net), claimable GST | Accounts payable | planned |
| Supplier payment | Accounts payable | Bank | planned |
| Spend / receive money | Expense or Bank | Bank or Income | planned |
| Company cost paid personally by a director | Expense | Amount owing to director | planned |
| Shares issued for cash | Bank | Share capital (no par value in Singapore) | planned |
| Convertible note / SAFE received | Bank | Convertible notes (accountant confirms classification) | planned |
| Grant received | Bank | Deferred grant income, released as conditions are met | planned |
| Depreciation | Depreciation expense | Accumulated depreciation | planned |

## Investor figures (management pack)

Income is positive, costs negative, exactly as in the workbook.

| Figure | Definition |
|---|---|
| Commercial revenue | Revenue lines typed **Commercial** |
| Direct costs | Cost lines in the category **Direct Costs** |
| Gross profit / margin | Commercial revenue + direct costs; margin = gross profit ÷ commercial revenue. Grants are left out on purpose. |
| Result | Total revenue + total costs (profit / loss before tax) |
| One-off costs | Cost lines ticked "one-off"; shown positive as the amount added back |
| Underlying result | Result excluding one-offs and excluding grant revenue |
| YTD average per quarter | YTD amount ÷ YTD months × months in the quarter, rounded to the cent |
| Projection rules | **Fixed** (an amount you type) or **% of** another revenue line. A cost "% of sales" = −(sales × rate). Rules that loop back on themselves are refused. |
| Average net burn | max(0, −YTD result) ÷ YTD months. A P&L figure, not cash actually spent. |
| Runway | Cash ÷ average net burn. Cash = "cash at end of YTD" if entered, otherwise the latest month-end cash (closed months first). The screen always says which one it used. |
| KPI "adds up over months" | YTD figure + each month's figure (e.g. units shipped) |
| KPI "level at a date" | Latest month that has a value, else the YTD figure (e.g. units on order) |
| Signed & ordered pipeline | Sum of deal values in the stages ticked as committed |

## Health checks

The app re-adds every total itself and compares it with the workbook. Each check has a level:

- **✕ error**: numbers do not add up.
- **! warn**: two figures disagree, or something is missing.
- **i note**: explains a method, or something worth a look.
- **✓ passed**: the check worked out.

| Area | What is checked |
|---|---|
| Historical | detailed P&L = filed result; rebuilt income statement = workbook; balance sheet balances; totals match; cash flow ends at balance-sheet cash; opening cash = prior closing; accumulated losses move by exactly the year's result (else matched to a flag); receivables that never move |
| Management pack | YTD and projection totals; KPIs with two different values; KPIs missing for the YTD; missing YTD cash; months with figures still open; "% of" rules vs actual ratio; committed deals with no value |
| Across both files | typed prior-year revenue vs filed accounts; cash at the last balance sheet vs the latest cash this year |
| Ledger | every journal sums to zero; trial balance balances; fingerprints intact; opening balances equal the balance sheet |
