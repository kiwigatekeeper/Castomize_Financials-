import type { ImportedTransaction, ManagementPack, PackMonth, TransactionsDataset } from '../domain/datasets';
import { Money } from '../domain/money';
import { mergeTransactions } from '../import/any';
import { monthly } from './datasets';

/**
 * From a bank or card statement to the Monthly tracker. Each payment belongs to
 * one line (matched by Claude or by hand); the amounts are added up here, never
 * by Claude. Nothing in this file changes the tracker except applyFill, which is
 * called with the figures the person ticked.
 */

/** The cash row of the tracker, next to its income and cost lines. */
export const CASH = 'cash';
const cellKey = (month: string, line: string) => `${month}|${line}`;
const wording = (t: ImportedTransaction) => `${Money.of(t.amount).isNegative() ? 'out' : 'in'}|${t.description.toLowerCase().replace(/\s+/g, ' ').trim()}`;

export type FillProblem = 'no-pack' | 'no-months' | 'currency' | 'other-months';

/** Why this file cannot fill the tracker, or null when it can. */
export function fillProblem(pack: ManagementPack | null, ds: TransactionsDataset): FillProblem | null {
  if (!pack) return 'no-pack';
  if (!pack.months.length) return 'no-months';
  // Amounts are never converted, so a file in another currency would be wrong in every cell.
  if ((ds.currency ?? 'SGD') !== (pack.currency || 'SGD')) return 'currency';
  return inTracker(pack, ds).length ? null : 'other-months';
}

export function inTracker(pack: ManagementPack, ds: TransactionsDataset): ImportedTransaction[] {
  const months = new Set(pack.months.map((m) => m.month));
  return ds.rows.filter((t) => months.has(t.date.slice(0, 7)) && !Money.of(t.amount).isZero());
}

/** A line that has since left the tracker counts as not decided. */
const lineOf = (pack: ManagementPack, t: ImportedTransaction) => (t.line === null || pack.lines.some((l) => l.id === t.line) ? t.line : undefined);

// ---------- payments, grouped by wording ----------

export interface PaymentGroup {
  key: string;
  description: string;
  direction: 'in' | 'out';
  rows: ImportedTransaction[];
  total: Money;
  line: string | null | undefined;
}

/** Payments with exactly the same wording and direction are decided together. */
export function paymentGroups(pack: ManagementPack, ds: TransactionsDataset): PaymentGroup[] {
  const groups = new Map<string, PaymentGroup>();
  for (const t of inTracker(pack, ds)) {
    const key = wording(t);
    const g = groups.get(key);
    if (g) { g.rows.push(t); g.total = g.total.plus(Money.of(t.amount)); if (g.line === undefined) g.line = lineOf(pack, t); }
    else groups.set(key, { key, description: t.description, direction: Money.of(t.amount).isNegative() ? 'out' : 'in', rows: [t], total: Money.of(t.amount), line: lineOf(pack, t) });
  }
  return [...groups.values()];
}

/** Uses again what was decided for the same wording before, in this file or another. Returns how many payments it settled. */
export function reuseMatches(pack: ManagementPack, ds: TransactionsDataset, all: TransactionsDataset[]): number {
  const known = new Map<string, string | null>();
  for (const d of [...all.filter((x) => x !== ds), ds]) for (const t of d.rows) {
    const line = lineOf(pack, t);
    if (line !== undefined) known.set(wording(t), line);
  }
  let settled = 0;
  for (const t of inTracker(pack, ds)) {
    const line = known.get(wording(t));
    if (lineOf(pack, t) === undefined && line !== undefined) { t.line = line; settled++; }
  }
  return settled;
}

// ---------- does the statement add up? ----------

export interface BalanceCheck { checked: number; breaks: ImportedTransaction[] }

/**
 * Follows the printed balance from line to line: previous balance + amounts = next
 * balance. A break means a figure was misread, a line is missing, or the balance
 * is an amount owed (a card statement).
 */
export function checkBalances(rows: ImportedTransaction[]): BalanceCheck {
  let running: Money | null = null;
  let checked = 0;
  const breaks: ImportedTransaction[] = [];
  for (const t of rows) {
    if (running) running = running.plus(Money.of(t.amount));
    if (t.balance === null) continue;
    const printed = Money.of(t.balance);
    if (running) { checked++; if (!running.equals(printed)) breaks.push(t); }
    running = printed;
  }
  return { checked, breaks };
}

// ---------- what would go into the tracker ----------

export type FillMode = 'replace' | 'add';

export interface FillRow {
  key: string;
  month: string;
  line: string;
  label: string;
  /** The tracker's figure now, and this file's own amount. */
  current: Money | null;
  amount: Money;
  payments: number;
  /** This file's amount that is already inside the current figure. */
  inside: Money | null;
  /** Proposed answer; the person can change both. */
  mode: FillMode;
  ticked: boolean;
  /** Why it is not ticked, when that needs a word. */
  why: string | null;
}

export interface FillMonth { month: string; closed: boolean; rows: FillRow[]; undecided: number; leftOut: number }

const currentOf = (m: PackMonth, line: string): Money | null => {
  const v = line === CASH ? m.cash : m.values[line];
  return v != null ? Money.of(v) : null;
};

/** The figure the tracker would show. "Add" never counts this file's own amount twice. */
export function after(row: FillRow, mode: FillMode): Money {
  if (mode === 'replace' || !row.current) return row.amount;
  return row.current.plus(row.amount).minus(row.inside ?? Money.zero());
}

/** Lines of this file that are also in another imported file (the same statement brought in twice, for example). */
export function sharedLines(ds: TransactionsDataset, all: TransactionsDataset[]): { name: string; count: number } | null {
  return all.filter((x) => x !== ds)
    .map((x) => ({ name: x.name, count: mergeTransactions(x.rows, ds.rows).duplicates }))
    .filter((x) => x.count > 0)
    .sort((a, b) => b.count - a.count)[0] ?? null;
}

export function planFill(pack: ManagementPack, ds: TransactionsDataset, all: TransactionsDataset[]): FillMonth[] {
  const rows = inTracker(pack, ds);
  const shared = sharedLines(ds, all) !== null;
  const balances = checkBalances(ds.rows);
  const closings = new Map(monthly(ds).map((m) => [m.month, m.closing]));

  /** The note a file left on a cell, as long as the cell still shows what the file left there. */
  const noteOf = (d: TransactionsDataset, key: string, current: Money | null) => {
    const n = d.filled?.[key];
    return n && current && Money.of(n.after).equals(current) ? Money.of(n.amount) : null;
  };

  const make = (m: PackMonth, line: string, label: string, amount: Money, payments: number): FillRow => {
    const key = cellKey(m.month, line);
    const current = currentOf(m, line);
    const inside = noteOf(ds, key, current);
    const fromOthers = all.some((d) => d !== ds && noteOf(d, key, current) !== null);
    const row: FillRow = { key, month: m.month, line, label, current, amount, payments, inside, mode: 'replace', ticked: true, why: null };
    if (current) {
      row.mode = inside || fromOthers ? 'add' : 'replace';
      if (!inside && !fromOthers) { row.ticked = false; row.why = 'There is already a figure'; }
      else if (!inside && shared) { row.ticked = false; row.why = 'Some lines are in another file too'; }
    }
    if (m.status === 'Closed') { row.ticked = false; row.why = 'Month closed'; }
    if (current && after(row, row.mode).equals(current)) { row.ticked = false; row.why = 'Already in the tracker'; }
    return row;
  };

  return pack.months.flatMap((m) => {
    const inMonth = rows.filter((t) => t.date.startsWith(m.month));
    if (!inMonth.length) return [];
    const out: FillRow[] = [];
    for (const l of pack.lines) {
      const mine = inMonth.filter((t) => t.line === l.id);
      // Also a line this file filled earlier whose payments have since moved elsewhere: its amount has to come out again.
      const emptied = !mine.length && noteOf(ds, cellKey(m.month, l.id), currentOf(m, l.id)) !== null;
      if (!mine.length && !emptied) continue;
      const row = make(m, l.id, l.label, Money.sum(mine.map((t) => Money.of(t.amount))), mine.length);
      if (emptied && row.ticked) row.why = 'Its payments moved to another line';
      out.push(row);
    }
    const closing = closings.get(m.month);
    if (closing) {
      const row = make(m, CASH, 'Cash balance (month end)', closing, 0);
      const last = inMonth.at(-1)!.date;
      const [y, mo] = m.month.split('-').map(Number);
      const daysLeft = new Date(Date.UTC(y!, mo!, 0)).getUTCDate() - Number(last.slice(8, 10));
      const latest = ds.rows.at(-1)!.date.startsWith(m.month);
      if (row.ticked && (balances.breaks.length || !balances.checked || closing.isNegative())) { row.ticked = false; row.why = 'Balance not certain: check it'; }
      else if (row.ticked && latest && daysLeft > 5) { row.ticked = false; row.why = `Last line is ${Number(last.slice(8, 10))} days into the month`; }
      out.push(row);
    }
    return [{
      month: m.month, closed: m.status === 'Closed', rows: out,
      undecided: inMonth.filter((t) => lineOf(pack, t) === undefined).length,
      leftOut: inMonth.filter((t) => t.line === null).length,
    }];
  });
}

/** Puts the chosen figures in the tracker, and notes on the file what it brought. */
export function applyFill(pack: ManagementPack, ds: TransactionsDataset, all: TransactionsDataset[], chosen: { row: FillRow; mode: FillMode }[]): void {
  for (const { row, mode } of chosen) {
    const m = pack.months.find((x) => x.month === row.month);
    if (!m) continue;
    const value = after(row, mode).round().toString();
    if (row.line === CASH) m.cash = value; else m.values[row.line] = value;
    for (const d of all) {
      const n = d.filled?.[row.key];
      if (!n || d === ds) continue;
      // Replaced: the other file's amount is gone. Added to: it is still in there, under the new figure.
      if (mode === 'replace' || !row.current || !Money.of(n.after).equals(row.current)) delete d.filled![row.key];
      else n.after = value;
    }
    if (row.amount.isZero()) delete ds.filled?.[row.key];
    else (ds.filled ??= {})[row.key] = { amount: row.amount.toString(), after: value };
  }
}
