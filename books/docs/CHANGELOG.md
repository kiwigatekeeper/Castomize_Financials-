# Changelog

## 0.19.0 · the figures are public

- **No password, no private link.** Everyone who opens the site sees the published figures, for reading only. The owner asked for it, knowing that a public repository keeps every version.
- A private link made with 0.18.0 still opens the site.
- `tools/publish-figures.ts` writes `figures.json`, now in clear.

## 0.18.0 · a private link instead of a password

- **Nothing to create, nothing to type.** The figures open with a private link; the device remembers it, so the plain address then works too. *Data & settings* has *Copy the private link* and *Forget the link*.
- Someone who comes without the link sees a page that says so, where it can be pasted.
- The figures in `figures.json` stay encrypted, in the same way as in 0.17.0.

## 0.17.0 · figures published with the site, behind a password

- **"Import a file" is gone from the site.** Documents are given to Claude in a chat; Claude prepares the figures and publishes them. The free AI, the API key and the PDF reader (`pdf/`) went with it, and an old key left in the browser is removed.
- **One password for everyone who may read.** The figures are published in `figures.json`, encrypted. The password is made in the browser and never handed over: the setup code sent to Claude can lock figures, not open them.
- **Published figures are for reading**: no editing, no *Edit figures* switch. *Stay signed in on this device* is a choice, and *Sign out* undoes it.
- *Data & settings* lists the documents behind the figures and every update.
- Figures saved in a browser before the first publication are kept, not shown any more, and can be downloaded.
- The page can no longer reach any other address, not even OpenRouter or the Claude API.
- The effect of exchange rates on cash has its own line in the cash flow statement, outside operating cash flow. Small amounts show in full on tiles (S$5, not S$0.0k).
- The copy that runs inside Claude (`npm run build:claude`) keeps *Import a file*. It also prepares the figures; `tools/lock-figures.ts` locks them.

## 0.16.0 · any financial document, put in the right sections

- **Where each figure goes.** A P&L, a balance sheet, a cash flow statement or a list of key figures no longer stops at an imported file: a new page shows every line, says what it is (revenue, staff cost, cash…) and where each period goes: Financial statements, Year to date, the Monthly tracker or the Outlook. Everything can be corrected, and nothing is saved before *Confirm*.
- **It checks itself.** Lines are added up against the printed totals, assets against liabilities and equity, opening cash against closing cash. A figure an AI gave that is not in the document's own text is shown in yellow.
- **It is careful.** A year already in the statements, or a cell of the tracker that holds another figure, is only replaced when asked. Budgets and forecasts stay apart from actual figures. A lone revenue line is not turned into a profit. Another currency needs a rate typed by you.
- **No workbook is needed to start.** The first P&L for this year creates the year to date, the tracker and the outlook; the first yearly accounts create the financial statements.
- **Free AI: Connect OpenRouter.** Scans, photos, reports, investor decks (PowerPoint) and Word files can be read by Gemma 4, Google's free model, through OpenRouter. You sign in there and come back: there is no key to copy. Only models marked free are ever asked for, and only a service listed as not training on what it receives. When the free service is busy the site waits, tries again, and goes on from where it stopped.
- Financial reports in PDF with text inside are read by the site itself when their totals add up, without any AI.
- **Run rates on the Snapshot**: revenue run rate per year, cash in the bank, and cash run rate per month. Both can be searched and added to My statements. With only past years loaded, the Snapshot shows the latest of them.
- **Undo** under Data & settings, History takes out everything one document put in.
- Fixed: an Excel table whose amounts look like Excel dates (25,000, 40,000) could be read with the wrong heading row.
- Claude with your own API key still works, under Data & settings, for those who want it.

## 0.15.0 · bank PDFs are read on the site itself, without a key

- **Drop a PDF statement and it is read at once, in the browser.** No Claude, no API key, no cost, and the file is not sent anywhere.
- **It proves itself**: the lines are added up against the balances printed on the statement, and the page says where to look when they do not follow.
- Several accounts or currencies in one PDF become separate lists. Next month's statement of the same account is offered as an addition to the same list.
- Locked PDFs ask for their password on the page; it is not kept.
- Tables by period (a P&L, a budget) and suppliers' invoices are read too, for you to check.
- **The Monthly tracker remembers**: a payment to the same company gets the same line as last time, whatever the reference or date in its wording. A few obvious ones are suggested from their wording. Both are marked, and one you empty stays empty.
- A scan or a photo says plainly what to do instead. The Claude API key is now optional, under Data & settings.
- New folder `pdf/` next to the page: Mozilla's pdf.js 6.5.438 (Apache 2.0), loaded only when a PDF is opened.

## 0.14.0 · a copy that runs inside Claude, without an API key

- **Second build, `npm run build:claude`.** The same app as a private Claude page. PDFs and photos are read on the person's own Claude plan; there is no key to add. The public site's build is unchanged in what it does.
- **Where the figures are:** in the person's own Claude account (the part of the page's store that only they can read), compressed and cut into small documents. A label says *Saved privately*, *Saving…*, *Not saved* or *Changed elsewhere*; two windows cannot silently overwrite each other.
- **PDFs become pictures in the browser** (pdf.js). A scanned page is cut into two sharp strips between lines and turned upright first; a PDF with its own text gives that text too.
- One file can hold several accounts or currencies: each becomes its own list.
- When a statement prints its opening and closing balances, the lines are added up and compared with them.
- Questions and downloads use the page's own windows; *Export PDF* gives one file that opens in any browser and prints.
- Backups move between the two versions both ways.
- Fixed in both: a blank page after each sideways page of the PDF report; a list in another currency is never added to a list of the same name.
- How it is built: files named `*.claude.ts` take the place of their neighbour in that build only (`claude-build.ts`).

## 0.13.1 · Bills & receipts stays quick with years of files

- With 1,500 receipts and 12,000 payments the page took more than 20 seconds to open; it now takes about half a second. The matching rules did not change.
- Long lists show the newest 100 first, with a button for more.

## 0.13.0 · Bills & receipts

- **New section, Financials → Bills & receipts.** A supplier's bill or a receipt read by Claude (PDF or photo, several per page is fine) is checked in a short form and kept there. You can also type one in.
- **Each one is matched to its bank payment.** An exact amount whose wording names the supplier is matched by itself; anything less certain is only proposed. You can choose another payment, or say it was paid another way.
- Shows what is to pay, what is overdue, receipts with no payment found, and payments with no bill or receipt.
- The line chosen for a receipt also goes to its payment, and the receipt is shown next to the payment when filling the Monthly tracker.
- The same document added twice is noticed. Several files can be sent to Claude in one go.
- **Fixed: money counted twice.** In 0.12, a receipt and the bank payment behind it could both go into the Monthly tracker. Bills and receipts now never add an amount, one of your own invoices cannot fill the tracker, and a list holding the same amounts as a statement already used is not ticked.
- Your company's name is now sent with a document, so Claude can tell a supplier's bill from your own invoice.
- The original PDF or photo is not stored: keep it somewhere safe.

## 0.12.1 · Books is now called Financials

- The app's name, the menu section and every message say *Financials* instead of *Books*. Older entries below keep the old name.
- Backups are now saved as `financials-backup-<date>.json`. Older `books-backup-…` files can still be restored.
- The names used to store data in the browser did not change, so saved figures and the Claude API key are still there.

## 0.12.0 · fill the Monthly tracker from a bank statement

- **Fill the Monthly tracker**: after a bank or card statement is imported, each payment is matched to a line of the tracker (by Claude, or by hand), added up by month, and shown next to the tracker's figures. Only the figures you tick are written.
- A PDF or photo read by Claude goes straight on to this page. For an Excel or CSV statement, open it under Books, Import a file and press *Fill the Monthly tracker*.
- Claude only chooses lines; the app does all the sums. Payments it is unsure of are left for you, and what is not income or a cost (transfers, loans, card repayments) is left out.
- **Checks**: the running balance is followed line by line to catch a misread amount; a figure you typed or a closed month is never ticked by itself; the same file, or the same statement imported twice, is not counted twice.
- *What Claude noticed*: up to five short remarks on the payments, such as one made twice.
- Choices are remembered: the same wording gets the same line next time, without asking Claude.
- The version before each fill is kept in History, with a *Restore* button.
- What is sent: the payments of that file and the names of the tracker's lines. Never the figures saved in Books.

## 0.11.0 · coloured drop-down sections in the menu

- Each main section of the menu has its own soft colour: Snapshot sand, Statements grey-blue, This year light clay, Pipeline dusty rose, Books grey-lilac. The colours are used in the menu only; the pages look the same as before.
- Statements, This year and Books are drop-downs: click one and its pages open underneath. Going to a page opens its section by itself. Several sections can be open at once.
- The current page is shown in black. If its section is closed, the section's header is shown in black instead.
- Phones and small windows get the same coloured sections behind the menu button, and the button takes the colour of the current section.

## 0.10.0 · menu on the right

- On a computer the menu is a list down the right side of the page, and stays in view while you scroll. Every page is visible at once, under its group (Statements, This year, Books), so there are no more drop-down lists. Resting the mouse on a page shows its description.
- The *Edit figures* switch, the "Unsaved changes" marker and the edit mode message sit under the list.
- Below 1000 px wide (phones, tablets, small windows) the menu is still one button with the current section, now on the right; the *Edit figures* switch moves to the left.

## 0.9.0 · read PDFs and photos with Claude

- **Read it with Claude**: drop a PDF or a photo (bank or card statement, receipt, bill, invoice, another company's P&L) on Import a file. With your own Claude API key, press *Send to Claude*: that one file is read and comes back as a table, which goes through the usual check page before anything is kept.
- The key is added under Data & settings or on Import a file. It stays in this browser: not in backups, not on GitHub, and sent only to the Claude API. *Forget key* removes it; *Erase all data* removes it too.
- Choice of model (Sonnet 5.6 by default, Opus 5.6, Haiku 5.5). After each read, the tokens used and the cost at list price are shown, and kept in History.
- Large phone photos are scaled down before sending; HEIC photos and old .xls files get a clear message.
- Security policy: the page can now reach `https://api.anthropic.com` and nothing else (it could reach nothing before).

## 0.8.0 · import any Excel or CSV file

- **Books → Import a file**: drop any Excel (.xlsx) or CSV file. The app guesses the layout (a list of dated amounts such as a bank statement, or a table of figures by period such as another P&L), shows exactly what it will read, and keeps it only once you confirm. Every guess can be changed column by column.
- **Remembered layouts**: the next file with the same headings is read the same way; a new statement from the same account is added to the same file, and overlapping lines are skipped.
- Dates and amounts written in many ways (day-first or month-first dates, brackets, DR/CR, decimal commas, currency symbols); CSV with commas, semicolons or tabs; the file's currency is guessed and kept (no conversion).
- Each imported file has its own page (money in and out by month, balance, categories, every line with a filter) and becomes searchable figures that work in My statements and the PDF report.
- Fix: charts on a page reached through a page transition now always draw.

## 0.7.0 · grouped menu, smoother moves

- The menu has 5 items instead of 10, so it fits on laptop screens: Snapshot · Statements (Financial statements, My statements) · This year (Year to date, Outlook, Monthly tracker) · Pipeline · Books (Ledger, Health check, Data & settings). Groups open on hover or click, with a one-line description of each page; arrows, Enter and Escape work too.
- The top bar is built once and stays on screen; only the page changes. The yellow highlight glides to the group you open, with a small bounce.
- Page changes "fade through": the old page leaves before the new one glides in, so the two never overlap.
- The phone menu shows the same groups with headings, and appears below 760 px.
- The search box shrinks before the top bar wraps.

## 0.6.1 · phone menu

- On phones and small tablets (980 px wide or less) the menu bar becomes one yellow button showing the current section; tapping it opens the full list. Tapping elsewhere or pressing Escape closes it. Computers keep the full bar.

## 0.6.0 · calmer look, clearer navigation

- No more emojis: page titles, buttons, notes and the loading screen are plain; the search and add boxes have drawn icons; notes use small "i" and "!" badges; the browser tab icon is a drawn "B".
- The yellow highlight in the menu slides from the section you leave to the one you open.
- Pages slide in from the side of the menu they sit on: further right in the menu, the page comes from the right; going back, from the left. Where the browser supports it, the old page slides out at the same time. Motion is off for people who ask their device for less.

## 0.5.0 · my statements

- **My statements** in the menu: build your own statement from any figure, side by side, period by period, with a small chart per figure. Start from a ready-made one (Investor summary, Profitability, Cash, Costs) or an empty one; add figures by typing, move them up or down, remove them, rename the statement, keep as many as you like. Saved in this browser with the rest of the books (and in backups).
- Per month or totals: amounts that add up over time can be shown as an average per month, so periods of different lengths compare fairly. Projection, targets and single months can be shown or hidden.
- New figures: EBITDA (excl. and incl. grants), operating cash flow and free cash flow. This year's EBITDA is commercial revenue minus every cost, because the management figures have no depreciation, interest or tax lines. Free cash flow only exists for the years with a filed cash flow statement.
- My statements can go into the PDF report, one page each.

## 0.4.0 · search bar

- **Search bar** at the top (press / to jump into it). Type part of a figure's name or an everyday word ("sales", "bank", "burn"); the best matches appear with their latest figure. Arrows and Enter, or a click, open the figure.
- **One page per figure**: the latest value, the per-month comparison with the previous period, the projection or target, a chart over time (filed accounts, actuals, projection, each in its own colour), every value in a table with a link to its page, a plain explanation, and related figures.
- Key figures are followed across sources: revenue, grants, gross profit and margin, profit, cash, burn and runway link the filed accounts to this year and the projection. Every statement line, P&L line, line of this year, cost category, KPI and the pipeline can be searched too.
- Months not closed yet are marked "(open)" so a partial month is never read as a full one.

## 0.3.0 · edit switch and investor PDF

- **Edit figures switch** in the menu. Off when the app opens: every figure is read-only and edit buttons are hidden, so nothing changes by accident. On: a striped band says so, and figures can be changed on screen.
  - Statements: every line of the detailed P&L, the balance sheet and the cash flow gets a box; totals add up by themselves and a ⚠ shows where they now differ from the workbook.
  - Year to date: one box per line.
  - Outlook, Monthly, Pipeline and Ledger actions only work with the switch on.
  - Every change is listed in History (Data page); statement changes have an Undo button.
- **Export PDF**: an investor report with a cover page and contents. Choose the sections and the title, check the preview, then Download PDF (the browser's "Save as PDF"). A4, statements upright, wide tables sideways, page numbers and the company name in the footer.
- Removed the "Source: …" lines and the subtitles under page titles.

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
