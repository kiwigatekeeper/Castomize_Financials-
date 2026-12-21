# Changelog

## 0.1.0 · first version

- Local-first app shell: Snapshot, Statements, Year to date, Outlook, Monthly, Pipeline, Ledger, Health, Data.
- Import of the financial statements workbook and the YTD / projections workbook, rows found by label.
- Every total rebuilt from line items and compared with the workbook; Health check lists differences.
- Editable assumptions (amounts, "% of" rules, categories, one-offs, KPIs, cash) with saved versions and restore.
- Double-entry core: exact-decimal money, journals that must sum to zero, reversals, fingerprint chain, lock date, opening balances from the last balance sheet, trial balance.
- Backups (download / restore), settings, history.
- Privacy: data files ignored by Git and refused by CI; the built page blocks all network requests.
- Tests: 36 unit and property tests with invented data, plus 3 private tests that run only against your own workbooks in private/.
