# 📒 Financials

**Your company's financials and investor numbers, on a website that only people with the private link can read.**

Documents (financial statements, bank statements, investor decks, workbooks) are given to Claude in a chat. Claude reads them, shows the figures for approval, and publishes them here, locked. Colleagues and investors open the private link, and read, search and export. Every total is added up again by the app, which says where the numbers disagree.

---

## 🔒 How the figures are protected

1. **The repository and the site are public, the figures are not readable.** They are published in one file, `figures.json`, encrypted (AES-256). Without the private link it is noise.
2. **The private link opens them.** The key is the part after `#`, which browsers never send to the server. The first time, the device remembers it; after that the plain address works too.
3. **The page talks to nobody.** Its security policy blocks every request except to the site itself. Spreadsheets, PDFs and backups are ignored by Git.

> Everyone with the link sees everything on the site. To take access away, publish again with a new link (`--new-link`). The history of a public repository keeps older locked files, so someone who kept an old link could still open the figures of that time.

---

## 🚀 Run it on your computer

You need [Node.js](https://nodejs.org) 20 or newer. In the VS Code terminal:

```bash
npm install      # once: downloads the building blocks
npm run dev      # starts the app, then open the link it prints (http://localhost:5173)
```


To build the site:

```bash
npm run build    # creates dist/index.html, the whole site in one file
npm run build:claude  # creates dist-claude/, the copy that runs inside Claude (no API key; see docs/CHANGELOG.md, 0.14.0)
```

The site is `index.html` with `figures.json` next to it. To publish figures from a backup file:

```bash
node tools/lock-figures.ts financials-backup.json ../figures.json                                  # the link stays the same
node tools/lock-figures.ts financials-backup.json ../figures.json --new-link link.txt SITE-ADDRESS  # first time, or a new link
```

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

GitHub Pages is free only for **public** repositories. Publishing is safe because the figures in it are locked, but your code becomes public. If you want it:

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
| **Data & settings** | The documents behind the figures, the updates, a backup, and forgetting the link on this device. Before the first publication: restore and settings. |

Published figures are for reading only. Before anything is published, the site shows what this browser has saved, and that can still be edited.

## 🗓️ Each update

1. Give the documents to Claude in the chat.
2. Check the figures it shows, and say yes.
3. Claude publishes them. The label at the top of the site shows the date of the last update.

---

## 🧱 What's inside

```
src/domain/      money (exact decimals), accounts, journals, opening balances, trial balance
src/import/      the .xlsx reader and the two workbook importers (they find rows by label)
src/reporting/   statements, YTD, outlook, tracker, pipeline, runway, health checks
src/store/       the lock and the published figures, local database (IndexedDB), backups
tools/           lock-figures.ts, which writes figures.json
src/ui/          screens and components
tests/           unit tests (invented numbers only) + a private test for your own files
docs/            accounting rules, design decisions, import guide, roadmap
```

`npm test` runs every test. If your real workbooks are in `private/` (ignored by Git), the tests also check the importers against them. CI never sees those files.

## ⚠️ What this is not

This is a bookkeeping and reporting tool, not an audit. Figures that go to investors should be reviewed by your accountant first.
