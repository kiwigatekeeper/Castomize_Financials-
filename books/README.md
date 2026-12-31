# 📒 Financials

**Your company's financials and investor numbers, on a website that keeps your figures in your own browser.**

Financials reads your Excel workbooks (financial statements, year-to-date figures, projections, monthly tracker, pipeline). It adds every total up again itself, and tells you where the numbers disagree. You can change any assumption and see the effect at once. It also starts a proper double-entry ledger from your last balance sheet.

---

## 🔒 Three privacy rules, built in

1. **GitHub only ever gets the code.** Spreadsheets, backups and anything in `private/` are ignored by Git. A check on GitHub also refuses any push that contains one.
2. **Your figures live only in your browser** (IndexedDB, on this computer). They are never uploaded.
3. **Most documents are read in your browser.** The built site can reach itself (to load its PDF reader, in `pdf/`) and two other addresses, OpenRouter and the Claude API; its security policy blocks every other request. Neither is used until you connect it and press a button that says so (*Read it with Gemma 4*, *Read it with Claude*). Then that one document is sent to be read, with your company's name. To match the payments of a statement to your Monthly tracker, those payments and the names of the tracker's lines are sent too. The other figures saved in Financials, your backups and your other files are never sent. Someone opening the site on another computer sees an empty app, not your numbers.

> Because data stays in one browser, **use Data → Download backup** regularly, and keep that file somewhere private.

---

## 🚀 Run it on your computer

You need [Node.js](https://nodejs.org) 20 or newer. In the VS Code terminal:

```bash
npm install      # once: downloads the building blocks
npm run dev      # starts the app, then open the link it prints (http://localhost:5173)
```

Then go to **Data**, drop in your two `.xlsx` files, and explore.

To build the site:

```bash
npm run build    # creates dist/index.html and dist/pdf/ (the PDF reader)
npm run build:claude  # creates dist-claude/, the copy that runs inside Claude (no API key; see docs/CHANGELOG.md, 0.14.0)
```

`dist/index.html` is the whole app in one file, about 640 KB. `dist/pdf/` must stay next to it: it is loaded only when a PDF is opened.

---

## 🐙 Put it on GitHub

1. On github.com: **+ → New repository**, choose **Private**, and don't add a README.
2. In VS Code, open this folder, then in the terminal:

   ```bash
   git init
   git add .
   git commit -m "Financials v0.1"
   git branch -M main
   git remote add origin https://github.com/YOUR-USERNAME/YOUR-REPO.git
   git push -u origin main
   ```

3. On GitHub, open the **Actions** tab: a green tick means it type-checked, all tests passed and it built. Each run keeps the built page under **Artifacts → books-site**.

Before each commit, look at the **Source Control** panel: you should never see `.xlsx`, `.csv` or `financials-backup-…json` files in the list.

### Optional: publish as a website

GitHub Pages is free only for **public** repositories. Publishing is safe because the site holds no data, but your code becomes public. If you want it:

1. Make the repository public (Settings → General → Danger Zone).
2. Settings → Pages → Source: **GitHub Actions**.
3. Settings → Secrets and variables → Actions → **Variables** → New: `PUBLISH_SITE` = `true`.
4. Push again. The site appears at `https://YOUR-USERNAME.github.io/YOUR-REPO/`.

---

## 🧭 The screens

| Screen | What it does |
|---|---|
| **Snapshot** | The investor view: revenue, margin, runway, KPIs, pipeline. Has a Print / save as PDF button. |
| **Statements** | Past years' income statement, balance sheet and cash flow, rebuilt from the detail, plus the workbook's flags. |
| **Year to date** | Summary P&L by category, revenue mix, where the money went. |
| **Outlook** | Next quarter, **with every assumption editable**: amounts, "% of sales" rules, categories, one-off costs, KPI targets, cash. |
| **Monthly** | Type each month's actuals, then close the month. Compares actuals with the projection. |
| **Pipeline** | Deals by stage, and which stages count as "signed & ordered". |
| **Bills & receipts** | What you bought, what is still to pay, the bank payment behind each document, and the payments with no document. |
| **Ledger** | Double-entry books: opening balances from the last balance sheet, journals, trial balance. |
| **Health** | Every check the app can run on its own: ✓ passed, i note, ! to check, ✕ problem. |
| **Data** | Import, backup/restore, settings (negative numbers, decimals, lock date), and the history of every saved version. |

**Edits are versioned.** Changes on Outlook, Monthly or Pipeline stay as drafts until you click **Save version**. Every saved version appears in Data → History, and you can restore any of them.

## 🗓️ Each month (5 minutes)

1. **Monthly**: type the month's figures, then set it to **Closed**.
2. **Pipeline**: update deal stages.
3. **Health**: read anything marked ! or ✕.
4. **Data**: download a backup.

---

## 🧱 What's inside

```
src/domain/      money (exact decimals), accounts, journals, opening balances, trial balance
src/import/      the .xlsx reader and the two workbook importers (they find rows by label)
src/reporting/   statements, YTD, outlook, tracker, pipeline, runway, health checks
src/store/       local database (IndexedDB) and backups
src/ui/          screens and components
tests/           unit tests (invented numbers only) + a private test for your own files
docs/            accounting rules, design decisions, import guide, roadmap
```

`npm test` runs every test. If your real workbooks are in `private/` (ignored by Git), the tests also check the importers against them. CI never sees those files.

## ⚠️ What this is not

This is a bookkeeping and reporting tool, not an audit. Figures that go to investors should be reviewed by your accountant first.
