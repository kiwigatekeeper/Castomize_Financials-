# Importing workbooks

> Since 0.17.0 this is done in the copy that runs inside Claude (`npm run build:claude`), not on the site. The OpenRouter connection and the API key of section 5 are not part of any build.

Drop files on **Financials → Import a file** (or on **Data & settings**). The two Castomize workbooks below are recognised by their sheet names and imported straight away. Any other Excel (.xlsx), CSV or PDF file goes through the check described in sections 3 and 4.

## 1. Financial statements

Recognised when the workbook has these sheets: `Hist_Data`, `Income Statement`, `Balance Sheet` and `Cash Flow Statement`. `Flags` is optional.

| Sheet | What is read |
|---|---|
| Hist_Data | Company name (B2). Period columns, starting at D in the row whose B cell starts with "Line item": label, basis on the next row, end date on the row after. Each detailed P&L line: label in B, category in C, optional flag code. The rows "Profit / (loss) before tax – per filed statements". |
| Income Statement | "Months in period", and every labelled row before "Key operating metrics" (kept only to check the rebuilt statement) |
| Balance Sheet | Rows under the "Assets", "Liabilities" and "Equity" headings. Lines before "Total current …" are current, lines after are non-current. Rows starting with "Total" are the workbook's totals. Reading stops at "Check…". |
| Cash Flow Statement | Rows under "Operating / Investing / Financing activities"; totals by label; stops at "Cash flow metrics" |
| Flags | Code (B), title (C), what happened (D), amount (E), source (F), below the "Issue" header |

The income statement categories the app knows are listed in `src/reporting/historical.ts` (`IS_LAYOUT`). A category it doesn't know still counts, on a line called "Other (not in the layout)".

## 2. Management pack (YTD, projection, monthly, pipeline)

Recognised when there is an `Inputs` sheet, a sheet whose name ends with "YTD" (not "YTD Dashboard"), and a sheet whose name contains "Projection".

| Sheet | What is read |
|---|---|
| Inputs | Company, Currency, Fiscal year, YTD months elapsed, Months in next quarter, Cash balance at end of YTD period, Undrawn funding (all by label in B, value in C). The KPI table under "KPI". Revenue types under "Revenue line". Cost categories and one-off Y/N under "Cost line". The targets under "… Targets". |
| … YTD | Revenue rows between "Revenue" and "Total Revenue"; cost rows between "Cost" and "Total Costs". Value column = the one with "S$" in the header row. |
| … Projections | The same layout. A formula like `=-G4*Inputs!C61` becomes a live "% of" rule. |
| Monthly Actuals | Month columns (dates in the "S$" header row), "Month status", line rows matched by label, cash and KPI rows |
| Pipeline | Stages between "Summary by stage" and "Total pipeline"; deals under the "Market" header |

## When a workbook changes

- **Inserted rows or columns are fine.**
- **Renamed labels** may stop a row being found. This shows as an import note on Data and on Health.
- To support a new layout, add an importer in `src/import/`. Add a test with an invented workbook too: see `tests/fixtures/` for how to build one in code.
- To check against your real files, put them in `private/` (ignored by Git) and run `npm test`.


## 3. Any other Excel or CSV file

Bank and card statements, another company's P&L, budgets, lists of invoices or expenses.

1. **The app guesses.** It picks the sheet with the most data, finds the heading row (lines above the table, such as the account name, are stepped over), then decides what the file is:
   - **a list of dated amounts** when one column is mostly dates and another mostly amounts. Each column gets a role: date, description, amount (+ in / − out), money in, money out, balance, category, or a DR/CR marker. The guess uses the headings ("Debit Amount", "Withdrawals", "Running Balance", "Narration"…) and the contents.
   - **a table of figures by period** otherwise: one column of line names, one column per period (2025, FY24, Q3 2026, Oct 2026, Excel dates).
2. **You check.** Every guess can be changed (sheet, heading row, kind of file, role of each column, day-first dates, currency). The preview shows exactly what will be kept, with totals and the number of rows left out.
3. **It remembers.** With "Remember this layout" ticked, the next file with the same headings is read the same way, and a statement from the same account is added to the same imported file. Lines already there (same date, amount and description) are skipped, so overlapping statements never count twice.

What is understood: dates like 2026-10-01, 01/10/2026 (day first unless a date proves otherwise), 1 Oct 2026, 01-Oct-26, Oct 1, 2026 and Excel dates; amounts like 1,234.56, (1,234.56), −1234.56, 1.234,56, S$ 1,234.56, 1,234.56 DR; CSV separated by commas, semicolons or tabs. PDFs are described in the next section. The old .xls format is not read (save as .xlsx or CSV).

Imported files stay in the browser like everything else. Each one becomes figures of its own (money in, money out, net cash flow, balance and categories by month, or each line of a table), which the search bar, My statements and the PDF report all use. Amounts keep the file's currency; nothing is converted.

## 4. PDFs, read in the browser

A PDF downloaded from a bank holds its own text. The site reads it by itself, with no key and without sending it anywhere (`src/import/statement.ts`, `src/import/pdf-tables.ts`; the PDF is opened by pdf.js, in `pdf/`).

- **Bank and card statements.** Columns are found from their headings (Withdrawals, Debit, Paid out, Débit…), and each amount goes under the column it is lined up with. Understood: a date printed once for several payments, dates without a year, descriptions over several lines, one amount column with signs or CR/DR, a balance printed once a day, several accounts or currencies in one file (each becomes its own list), dates printed under the description.
- **It checks itself.** Opening balance + lines = closing balance, or line by line along the running balance. When they do not follow, the page says from which date to look.
- **Locked PDFs** ask for their password on the page. It opens the file once and is not kept.
- **Financial statements and tables by period** (a P&L, a balance sheet, a cash flow statement, a budget): each page becomes a statement, and the page *Where each figure goes* opens (section 8).
- **Invoices and receipts** fill in a first draft of the bill form, next to a picture of the page.
- **Scans and photos hold no text.** Download the original from the bank, type the receipt in with its picture next to the form, or let an AI read it (section 5).

## 5. Scans, photos, reports and decks, read by an AI (optional)

Documents that only exist as a scan or a picture (JPEG, PNG, WebP or GIF; HEIC photos must be exported as JPEG first), PowerPoint and Word files, or a PDF the site did not understand.

### Gemma 4, free, through OpenRouter

1. **Connect OpenRouter once**, on Import a file or under Data & settings. You sign in on openrouter.ai in another tab and approve; OpenRouter gives this browser a key of its own (OAuth with PKCE, `src/store/free-ai.ts`). It is called *Financials* in your OpenRouter account, where you can delete it. It is not in backups and not on GitHub.
2. **Drop the file and press *Read it with Gemma 4*.** The document is read a few pages at a time. A scan is cut into sharp strips; a PDF with text gives its text and a picture of each page; PowerPoint and Word give their text, tables and the figures behind their charts, not their pictures.
3. **What it may use** (`src/import/openrouter.ts`): two sizes of Gemma 4, both marked `:free`; Google AI Studio only; `data_collection: deny`, which refuses services that may train on what they receive. OpenRouter lists Google AI Studio as keeping requests for 55 days (December 2026).
4. **Limits**: 50 requests a day on a free account, failed tries included; a document takes one or a few. The free service is often busy: the site tries up to five times, then offers *Try again*, which does not ask twice for what was already read.

### Claude, paid, with your own API key

1. **Add your Claude API key once**, under Data & settings. It is paid by use. It is kept in this browser only (not in backups, not on GitHub) and sent only to the Claude API.
2. **Drop the file and press *Read it with Claude*.** That file is sent, with your company's name; if it is a statement, the next step then sends its payments. Large photos are scaled down first. A PDF can be up to 30 MB; a very long statement is better split by month.
3. **Claude returns a table**: a list of dated amounts (date, description, category, money in, money out, balance), a table of figures by period, or one line per bill or receipt (section 7). It is asked to copy figures exactly, never to estimate them, and to say in a note what it left out or could not read.
4. **You check it** on the usual page, with a warning to compare it with the original, then import it like any spreadsheet. A statement of an account you already imported (same name) is offered as an addition to it, duplicates skipped.
5. **A statement goes on to the Monthly tracker** (section 6).

After each read, the tokens used and the cost at list price are shown and kept in History. The request uses API version 2026-10-21 and JSON structured outputs; see `src/import/claude.ts`.

## 6. From a statement to the Monthly tracker

Works for any imported list of dated amounts (Excel, CSV, PDF or photo) in the tracker's currency, for the months the tracker has. The tracker needs its months and lines first: from the YTD / projections workbook, or from a P&L for this year (section 8).

1. **Each payment gets a line.** You choose it once; the next payment to the same company gets the same line, marked *Same line as last time*. When a line's name fits the wording (payroll → Salaries), it is suggested and marked. With an AI connected, it can propose the rest (it receives the payments of this file and the names of the tracker's lines, no saved figure). *Not income or a cost* leaves a payment out: transfers between your accounts, loans, card repayments, tax payments. The same wording gets the same line in later files.
2. **The sums by month are shown next to the tracker's figures.** Empty cells are ticked. A cell that already has a figure, or a closed month, is not: choose *Replace the figure* or *Add to the figure*. The month-end balance is offered as cash when the running balance follows the amounts.
3. **Put the figures in.** The version before is kept in Data & settings, History.

Opened again, a file only offers what is new. The calculation is in `src/reporting/fill.ts`.

## 7. Bills and receipts

A supplier's bill, invoice or receipt goes to **Financials → Bills & receipts** after a check of its supplier, date, total, GST and purpose. One photo or PDF can hold several. One of your own invoices is kept as an imported file for now and does not fill the tracker.

Payments are looked for in every imported statement, from 7 days before the document's date to 90 days after it is due. An exact amount with the supplier's name or the document's number in the bank's wording is matched by itself. An exact amount alone is proposed with *Yes*. Amounts in another currency are never compared, only names.

The original file is not kept, only what was read from it. The matching is in `src/reporting/bills.ts`.

## 8. Where each figure goes

Opens for any table that is a statement or key figures: read by an AI, found in a PDF, or imported from Excel or CSV. It can be opened again from the page of the imported file.

1. **What each line is.** An AI says it with the document; otherwise the wording does (`src/reporting/recognise.ts`). Lines that are not certain are marked. *Total* lines are only used to check.
2. **Where each period goes**, at the top of its column. Full years go to the Financial statements. A period from January to the month your year to date runs to goes to Year to date (nine monthly columns are added up). A single month goes to the Monthly tracker when the tracker has it. A plan for the next quarter goes to the Outlook. From a balance sheet in the middle of a year, only the cash is used. Anything else stays in the imported file, with the reason.
3. **Signs and units.** Amounts are shown in full and costs are negative, whatever the document prints. *Amounts are printed in thousands* is noticed from the headings and can be changed.
4. **Totals printed without their detail**: when a summary gives revenue, gross profit and EBITDA only, the costs between them are worked out and marked as such.
5. **Confirm** writes everything at once. *Undo* in History takes it all out again.

The rules are in `src/reporting/place.ts`; an AI never does a sum. What a document cannot fill yet: the deals of the Pipeline, and the Ledger.
