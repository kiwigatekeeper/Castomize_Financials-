# Design decisions

Short records of choices that shape the app. Newest last.

## 001 · Local-first: GitHub holds code, never data
Company figures are confidential, and GitHub Pages is free only for public repositories. So data is loaded into the browser and stored in IndexedDB on the user's computer. Git ignores spreadsheets, CSVs, PDFs, backups and `private/`, and CI fails if one is committed. **Trade-off:** data lives in one browser, so backups (Data → Download backup) are essential.

## 002 · The built page cannot make network requests
The production build adds a Content-Security-Policy with `connect-src 'none'`. Even on a public URL the app cannot send figures anywhere. **Trade-off:** live features (bank feeds, Claude reading documents, exchange rates) cannot run in this build. They need a different hosting choice (see ROADMAP).

## 003 · One self-contained HTML file
`vite-plugin-singlefile` inlines all code and styles into `dist/index.html`. It runs on GitHub Pages, from a download, or as an artifact, with no server.

## 004 · Exact decimals for every amount
decimal.js through a `Money` class; amounts stored as text. Floats are only accepted at the Excel import boundary and are cleaned there (see ACCOUNTING_RULES).

## 005 · Recompute, never trust spreadsheet totals
Importers read line items. Every subtotal is rebuilt and compared with the workbook's own figure, and differences are shown, not hidden.

## 006 · Find rows by label, not by cell address
Importers search for labels ("Total Revenue", "Cash balance at end of YTD period"). Inserting a row in Excel does not break the import; renaming a label might, and that appears as an import note.

## 007 · Own .xlsx reader
A ~150-line reader on top of fflate (unzip) instead of a large spreadsheet library. It reads cached values and formula text (to recognise rules like COGS = sales × 62%). It avoids known vulnerabilities in old npm releases of popular libraries.

## 008 · No UI framework
Plain TypeScript and the DOM, with a tiny `h()` helper that always inserts spreadsheet text as text, never HTML. Fewer dependencies, easier for one person to maintain.

## 009 · Fingerprinted journals
IndexedDB can be edited with browser dev tools. Each journal carries a SHA-256 chained to the previous one, so tampering is detected (not prevented).

## 010 · Edits are drafts until "Save version"
Assumption changes are applied live but saved only on request, each save with a snapshot in History. Any version can be restored.
