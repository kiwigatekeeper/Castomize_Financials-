# Roadmap

Built in the order of the lean plan. Each phase ends when its checks pass.

| Phase | Scope | Status |
|---|---|---|
| 0 | Foundations: money, local database, backups, health check, app shell, CI | ✅ v0.1 |
| — | Import of the financial statements and management-pack workbooks, investor screens, editable assumptions | ✅ v0.1 |
| 1 | Ledger core: chart of accounts (✅ starter), opening balances (✅), trial balance (✅), manual journals screen, general ledger, account transactions | in progress |
| 2 | Sales and purchases: contacts, invoices, credit notes, bills, payments, allocations, director expenses, aged receivables/payables (golden examples A–F) | next |
| 3 | Document inbox: upload bills, receipts, invoices, funding papers; suggested entries you confirm | needs a decision* |
| 4 | Banking: CSV statement import, duplicate detection, reconcile (Match · Create · Transfer · Discuss), bank rules (golden example H) | planned |
| 5 | Reports from the ledger: P&L, balance sheet, cash flow, GST F5 draft, drill-down, exports | planned |
| 6 | Funding register, fixed assets, foreign currency (golden examples D, G) | planned |
| 7 | Budgets, forecast scenarios (Base / Upside / Downside), runway, investor pack export | planned |
| 8 | Hardening: backup-restore drill, accessibility check, accountant review | planned |

\* **Decision for Phase 3.** Having Claude read documents needs a network connection, which this build blocks on purpose (DECISIONS 002). There are two options:

- run that part as a private Claude-hosted app, or
- add your own API key in a local-only build.

The rest of the app works either way.
