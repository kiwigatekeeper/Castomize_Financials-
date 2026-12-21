import { Money } from './money';
import type { Account } from './accounts';
import type { Journal } from './journal';

export interface TrialBalanceRow {
  code: string;
  name: string;
  debit: Money;
  credit: Money;
  net: Money; // debit − credit
}

export interface TrialBalance {
  asAt: string;
  rows: TrialBalanceRow[];
  totalDebit: Money;
  totalCredit: Money;
  balanced: boolean;
}

/** Every report is derived from journal lines (build spec principle 1). */
export function trialBalance(journals: Journal[], chart: Account[], asAt: string): TrialBalance {
  const net = new Map<string, Money>();
  for (const j of journals) {
    if (j.date > asAt) continue;
    for (const l of j.lines) {
      net.set(l.accountCode, (net.get(l.accountCode) ?? Money.zero()).plus(Money.of(l.amount)));
    }
  }
  const rows: TrialBalanceRow[] = [];
  for (const account of chart) {
    const n = net.get(account.code);
    if (!n || n.isZero()) continue;
    rows.push({
      code: account.code,
      name: account.name,
      debit: n.isPositive() ? n : Money.zero(),
      credit: n.isNegative() ? n.negated() : Money.zero(),
      net: n,
    });
  }
  // Accounts that are in journals but missing from the chart still show up, never hidden.
  for (const [code, n] of net) {
    if (chart.some((a) => a.code === code) || n.isZero()) continue;
    rows.push({ code, name: '(not in chart)', debit: n.isPositive() ? n : Money.zero(), credit: n.isNegative() ? n.negated() : Money.zero(), net: n });
  }
  rows.sort((a, b) => a.code.localeCompare(b.code));
  const totalDebit = Money.sum(rows.map((r) => r.debit));
  const totalCredit = Money.sum(rows.map((r) => r.credit));
  return { asAt, rows, totalDebit, totalCredit, balanced: totalDebit.equals(totalCredit) };
}
