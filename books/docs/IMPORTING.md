# Importing workbooks

Drop `.xlsx` files on **Data**. The app recognises two layouts by their sheet names.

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
