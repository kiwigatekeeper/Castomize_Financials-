# Design decisions

Short records of choices that shape the app. Newest last.

## 001 · Local-first: GitHub holds code, never data
Company figures are confidential, and GitHub Pages is free only for public repositories. So data is loaded into the browser and stored in IndexedDB on the user's computer. Git ignores spreadsheets, CSVs, PDFs, backups and `private/`, and CI fails if one is committed. **Trade-off:** data lives in one browser, so backups (Data → Download backup) are essential.

## 002 · The built page cannot make network requests (changed by 011)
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

## 011 · One exception to 002: reading PDFs and photos with Claude
PDFs and photos (statements, receipts, bills, other P&Ls) cannot be read reliably in the browser, so the person can add their own Claude API key and send one chosen file to the Claude API, which returns it as a table. The security policy now allows `connect-src https://api.anthropic.com` and nothing else. The key stays in the browser's local storage, outside the books, so it is never in a backup, never in the repository and only ever sent to that address. Nothing is sent until the person presses *Send to Claude* on a file; the figures already in Books never leave the browser. The answer goes through the same check page as any spreadsheet, with a warning to compare it with the original. **Trade-off:** the chosen file is processed by Anthropic, and each read is billed to the person's API account (the use is shown after each read and logged in History). Like the figures in IndexedDB, the key can be read by any page served from the same origin, so only Books should be published at that address.

## 012 · Claude sorts payments, the app does the sums
To fill the Monthly tracker from a statement, a second request sends the payments of that file (description, date, amount) and the names and groups of the tracker's lines, and gets back one line per payment, or "none" or "unsure". No figure saved in Books is sent. Adding up is done here with exact decimals, so no total depends on Claude's arithmetic (see 005). Nothing is written before the person ticks it, and each file notes what it put in each cell, so opening it again or adding a second account never counts money twice. If a cell has changed since, the note no longer counts and the figure is treated as typed. **Trade-off:** a statement shows money moving, GST included, which differs from invoices when they are issued; the page says so.

## 013 · A receipt explains a payment, it is not a second one
Bills and receipts are kept apart from imported statements and never add an amount to the Monthly tracker: only the statement line does. A receipt gives that line its meaning (supplier, purpose, tracker line) and its proof. A match is made without asking only when the amount is exact, the bank's wording names the supplier or quotes the document number, and no other payment fits as well. Payments have no number of their own, so they are named by file, date, amount and wording; if a statement is deleted, its bills simply have no payment again. **Trade-off:** something paid in cash or with a personal card is in no statement, so it has to be typed in the tracker by hand.

## 014 · A free AI, and what it is not trusted with
The person wanted any document read without an API key. A Claude plan cannot power another website, so the site connects to OpenRouter (sign-in, no key to copy) and asks Gemma 4, whose free version is served by Google AI Studio, listed as not training on requests. `connect-src` now also allows `https://openrouter.ai`. **Trade-off:** it is a smaller model, limited to 50 requests a day and often busy. So it only transcribes and names what each line is; sums, signs, units and places are worked out here; figures missing from the document's own text are marked; the person confirms. Documents the site can read by itself never go to it.

## 015 · Figures from a document go to sections only through one page
Whatever read the document, the same page (*Where each figure goes*) shows every figure with its destination before anything is written, never replaces a figure without being asked, and leaves one entry in History that undoes all of it.

## 016 · Figures on a public site, locked (changes 001, 011 and 014)
Reading documents on the site needed an AI, and every AI the site could reach was paid, busy or not private. The owner now gives documents to Claude in a chat, and wants colleagues and investors to see the result on the public site. GitHub Pages cannot check a password, so the figures themselves are encrypted: AES-256-GCM, with a new key for each publication, sealed to a P-256 public key (ECDH, HKDF). The private key is in the file too, wrapped with a key made from the password (PBKDF2-SHA-256, 600,000 rounds). Because the file is public and can be attacked at leisure, the password is always generated (16 characters, about 79 bits) and cannot be chosen. The person who publishes only needs the public half, so the password never appears in a chat. **Trade-off:** one password opens everything for everyone; old locked files stay in the repository's history; a lost password cannot be recovered, only replaced.

The code that reads files with OpenRouter or an API key is no longer part of any build. It stays in the source, with its tests, in case the choice is made again.

## 017 · A private link instead of a password (changes 016)
The owner found the password useless: one more thing to create, keep and pass on. The figures still cannot be left readable on a public site, so the secret moved into the link (24 characters, about 119 bits, after `#`, which is never sent to a server). The encryption is the one of 016. The link is made by the tool that publishes, so whoever publishes knows it. **Trade-off:** a link is easier to forward than a password, and stays in browser histories; replacing it is one command.

## 018 · Figures in clear (replaces 016 and 017)
The owner wants the site open to everyone, without a password or a private link, and confirmed it after being told that directors' pay, loans and losses become readable by anyone and stay in the repository's history. The encryption was removed rather than left unused; it is in the history (0.17.0 and 0.18.0) if it is wanted again. **Trade-off:** publishing cannot be taken back, so figures are shown for approval before each update.
