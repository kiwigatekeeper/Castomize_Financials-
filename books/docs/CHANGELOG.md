# Changelog

## 0.2.0 · new look

- Same style as the other Castomize sites: logo sticker, thick ink outlines with solid shadows, pastel KPI tiles (big number, small label), dark table headers.
- Fonts: Fredoka for headings, numbers and buttons; Montserrat for text. Both are open-source (SIL Open Font License 1.1) and embedded in the page, so nothing is downloaded from a font service.
- Smoother: the menu stays at the top while you scroll, pages glide in when you change section, chart bars grow in, buttons press down, messages slide in and out. All motion is switched off for people whose device asks for reduced motion.
- Charts: outlined rounded bars, labels on two lines instead of tilted, short axis numbers (300K).
- Safety: a .gitignore at the top of the repository keeps spreadsheets, PDFs, CSVs and backups out of GitHub.

## 0.1.0 · first version

- Local-first app shell: Snapshot, Statements, Year to date, Outlook, Monthly, Pipeline, Ledger, Health, Data.
- Import of the financial statements workbook and the YTD / projections workbook, rows found by label.
- Every total rebuilt from line items and compared with the workbook; Health check lists differences.
- Editable assumptions (amounts, "% of" rules, categories, one-offs, KPIs, cash) with saved versions and restore.
- Double-entry core: exact-decimal money, journals that must sum to zero, reversals, fingerprint chain, lock date, opening balances from the last balance sheet, trial balance.
- Backups (download / restore), settings, history.
- Privacy: data files ignored by Git and refused by CI; the built page blocks all network requests.
- Tests: 36 unit and property tests with invented data, plus 3 private tests that run only against your own workbooks in private/.
