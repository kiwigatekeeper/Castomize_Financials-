import type { TransactionsDataset } from '../domain/datasets';
import { Money } from '../domain/money';

/** Summaries of an imported list of dated amounts (a bank statement, for example). */

export interface MonthSummary {
  month: string; // YYYY-MM
  moneyIn: Money;
  moneyOut: Money; // negative
  net: Money;
  /** Balance after the month's last line, when the file has a balance column. */
  closing: Money | null;
  count: number;
}

export function monthly(ds: TransactionsDataset): MonthSummary[] {
  const months = new Map<string, MonthSummary>();
  for (const t of ds.rows) {
    const key = t.date.slice(0, 7);
    const m = months.get(key) ?? { month: key, moneyIn: Money.zero(), moneyOut: Money.zero(), net: Money.zero(), closing: null, count: 0 };
    const a = Money.of(t.amount);
    if (a.isNegative()) m.moneyOut = m.moneyOut.plus(a); else m.moneyIn = m.moneyIn.plus(a);
    m.net = m.net.plus(a);
    if (t.balance !== null) m.closing = Money.of(t.balance);
    m.count++;
    months.set(key, m);
  }
  return [...months.values()].sort((a, b) => a.month.localeCompare(b.month));
}

export interface CategorySummary { category: string; moneyIn: Money; moneyOut: Money; net: Money; count: number }

export const NO_CATEGORY = 'Not categorised';

export function byCategory(ds: TransactionsDataset): CategorySummary[] {
  const cats = new Map<string, CategorySummary>();
  for (const t of ds.rows) {
    const key = t.category?.trim() || NO_CATEGORY;
    const c = cats.get(key) ?? { category: key, moneyIn: Money.zero(), moneyOut: Money.zero(), net: Money.zero(), count: 0 };
    const a = Money.of(t.amount);
    if (a.isNegative()) c.moneyOut = c.moneyOut.plus(a); else c.moneyIn = c.moneyIn.plus(a);
    c.net = c.net.plus(a);
    c.count++;
    cats.set(key, c);
  }
  return [...cats.values()].sort((a, b) => a.net.amount.comparedTo(b.net.amount));
}

export function totals(ds: TransactionsDataset): { moneyIn: Money; moneyOut: Money; net: Money; first: string | null; last: string | null; latestBalance: Money | null } {
  const ms = monthly(ds);
  return {
    moneyIn: Money.sum(ms.map((m) => m.moneyIn)),
    moneyOut: Money.sum(ms.map((m) => m.moneyOut)),
    net: Money.sum(ms.map((m) => m.net)),
    first: ds.rows[0]?.date ?? null,
    last: ds.rows.at(-1)?.date ?? null,
    latestBalance: [...ms].reverse().find((m) => m.closing)?.closing ?? null,
  };
}
