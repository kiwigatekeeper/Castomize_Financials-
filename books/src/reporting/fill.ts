import type { Bill, ImportedTransaction, ManagementPack, PackMonth, TransactionsDataset } from '../domain/datasets';
import { Money } from '../domain/money';
import { mergeTransactions } from '../import/any';
import { billsByPayment, paymentsOf, sameMoney } from './bills';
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

export type FillProblem = 'document' | 'no-pack' | 'no-months' | 'currency' | 'other-months';

/** Why this file cannot fill the tracker, or null when it can. */
export function fillProblem(pack: ManagementPack | null, ds: TransactionsDataset): FillProblem | null {
  // A single invoice is paid through the bank: counting both would count the money twice.
  if (ds.document) return 'document';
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
  /** Set when the line is only a suggestion. */
  hint?: 'before' | 'name';
  key: string;
  description: string;
  direction: 'in' | 'out';
  rows: ImportedTransaction[];
  total: Money;
  line: string | null | undefined;
  /** Bills and receipts already matched to these payments. */
  bills: Bill[];
}

/**
 * Payments with exactly the same wording and direction are decided together,
 * unless they already have different lines (vague wording such as "FAST PAYMENT").
 */
export function paymentGroups(pack: ManagementPack, ds: TransactionsDataset, bills: Bill[] = []): PaymentGroup[] {
  const lines = new Map<string, Set<string | null | undefined>>();
  const rows = inTracker(pack, ds);
  for (const t of rows) lines.set(wording(t), (lines.get(wording(t)) ?? new Set()).add(lineOf(pack, t)));
  const explained = billsByPayment(bills);
  const keys = new Map(paymentsOf(ds).map((p) => [p.row, p.key]));
  const groups = new Map<string, PaymentGroup>();
  for (const t of rows) {
    const line = lineOf(pack, t);
    const key = lines.get(wording(t))!.size > 1 ? `${wording(t)}|${line ?? (line === null ? '-' : '')}` : wording(t);
    let g = groups.get(key);
    if (!g) groups.set(key, g = { key, description: t.description, direction: Money.of(t.amount).isNegative() ? 'out' : 'in', rows: [], total: Money.zero(), line, bills: [] });
    g.rows.push(t);
    if (line !== undefined && (t.hint === 'before' || t.hint === 'name')) g.hint = t.hint;
    g.total = g.total.plus(Money.of(t.amount));
    g.bills.push(...(explained.get(keys.get(t) ?? '') ?? []));
  }
  return [...groups.values()];
}

/**
 * Uses again what was decided for the same wording before, in this file or another
 * (the latest file wins). Wording that went to different lines within one file says
 * nothing by itself, so it is left to decide. Returns how many payments it settled.
 */
export function reuseMatches(pack: ManagementPack, ds: TransactionsDataset, all: TransactionsDataset[]): number {
  const known = new Map<string, Set<string | null>>();
  for (const d of [...all.filter((x) => x !== ds), ds]) {
    const here = new Map<string, Set<string | null>>();
    for (const t of d.rows) {
      const line = lineOf(pack, t);
      if (line !== undefined) here.set(wording(t), (here.get(wording(t)) ?? new Set()).add(line));
    }
    for (const [w, lines] of here) known.set(w, lines);
  }
  let settled = 0;
  for (const t of inTracker(pack, ds)) {
    const lines = known.get(wording(t));
    if (lineOf(pack, t) === undefined && t.hint !== 'no' && lines?.size === 1) { t.line = [...lines][0]!; settled++; }
  }
  return settled;
}

// ---------- suggestions, without Claude ----------

/** Words that say how money moved, not who it went to. */
const HOW = new Set(('fast payment payments paynow transfer transfers trf tfr giro inward outward credit debit card purchase receipt received remittance fund funds ref reference txn '
  + 'transaction from the and via othr othe other ict internet banking mobile nets pos visa mastercard sgd usd eur gbp inv invoice part bill pte ltd llp llc inc limited gmbh net '
  + 'jan feb mar apr may jun jul aug sep sept oct nov dec january february march april june july august september october november december payee payees incoming outgoing virement carte paiement').split(' '));
/** Too vague to mean the same thing twice. */
const VAGUE = new Set(['cheque', 'chq', 'cash', 'cash withdrawal', 'withdrawal', 'atm', 'cash withdrawal atm', 'deposit', 'cash deposit', 'misc', 'retrait']);

/** Who or what a payment is about: "DEBIT CARD PURCHASE 17NOV LUMEN CLOUD HOSTING USD 129.00" gives "lumen cloud hosting". */
export function gist(description: string): string | null {
  const words = description.toLowerCase().split(/[^\p{L}\d&'’]+/u).filter((w) => w && !/\d/.test(w));
  const who = words.filter((w) => w.length > 2 && !HOW.has(w)).slice(0, 4).join(' ');
  return who && !VAGUE.has(who) ? who : null;
}

const MEANING: [description: RegExp, line: RegExp][] = [
  [/payroll|salar|\bwages?\b|\bcpf\b/, /salar|payroll|wage|staff|people|manpower|personnel/],
  [/\brent(al)?\b|\blease\b/, /\brent|\blease|premises/],
  [/utilit|electric|\bsp (services|group)\b|singtel|starhub|telecom|\bwater\b/, /utilit|electric|telecom|internet|phone/],
  [/insur/, /insur/],
  [/hosting|cloud|software|subscription|google|microsoft|adobe|github|\baws\b|slack|notion|zoom|openai|anthropic|figma|canva/, /software|subscription|cloud|hosting|\bit\b|\btools?\b/],
  [/service charge|account fee|bank charge|cable charge|handling (fee|charge)|commission/, /\bbank\b/],
  [/\bgrab\b|taxi|comfort|gojek|airline|airways|scoot|hotel|\bmrt\b|transit/, /travel|transport/],
  [/\bdhl\b|fedex|\bups\b|singpost|ninja ?van|courier|freight|logistic/, /ship|freight|logistic|courier|deliver/],
  [/facebook|\bmeta\b|linkedin|marketing|advert/, /market|advert/],
  [/\blaw\b|legal|notar/, /legal/],
  [/audit|accounting|\bacra\b|secretar/, /audit|account|secretar|complian/],
  [/\bgrant\b|enterprise singapore|enterprisesg/, /grant/],
];
const PLAIN = new Set(['cost', 'costs', 'expense', 'expenses', 'fees', 'other', 'others', 'general', 'income', 'revenue', 'total', 'goods', 'sold', 'sales', 'services', 'service', 'direct']);

/** The one line whose name fits the wording, or null when none or several do. */
export function lineFromWording(pack: ManagementPack, description: string, direction: 'in' | 'out'): string | null {
  const text = description.toLowerCase();
  const words = text.split(/[^\p{L}]+/u).filter((w) => w.length >= 4);
  const fits = pack.lines.filter((l) => l.kind === (direction === 'in' ? 'revenue' : 'cost')).filter((l) => {
    const label = l.label.toLowerCase();
    if (MEANING.some(([d, line]) => d.test(text) && line.test(label))) return true;
    return label.split(/[^\p{L}]+/u).some((w) => w.length >= 4 && !PLAIN.has(w) && words.some((o) => (w.length > 4 ? o.slice(0, 5) === w.slice(0, 5) : o === w)));
  });
  return fits.length === 1 ? fits[0]!.id : null;
}

/**
 * Fills in what can be told without asking: first who the payment went to last
 * time, then (when `names` is true) a line whose name fits the wording. Both are
 * marked as suggestions. A line the person emptied stays empty.
 */
export function suggestLines(pack: ManagementPack, ds: TransactionsDataset, all: TransactionsDataset[], names: boolean): number {
  const known = new Map<string, Set<string | null>>();
  const key = (t: ImportedTransaction) => { const g = gist(t.description); return g && `${Money.of(t.amount).isNegative() ? 'out' : 'in'}|${g}`; };
  for (const d of [...all.filter((x) => x !== ds), ds]) {
    const here = new Map<string, Set<string | null>>();
    for (const t of d.rows) {
      const line = lineOf(pack, t);
      const k = key(t);
      if (line === undefined || !k || t.hint === 'name') continue;
      here.set(k, (here.get(k) ?? new Set()).add(line));
    }
    for (const [k, lines] of here) known.set(k, lines);
  }
  let settled = 0;
  for (const t of inTracker(pack, ds)) {
    if (lineOf(pack, t) !== undefined || t.hint === 'no') continue;
    const k = key(t);
    const before = k ? known.get(k) : undefined;
    if (before?.size === 1) { t.line = [...before][0]!; t.hint = 'before'; settled++; continue; }
    const line = names ? lineFromWording(pack, t.description, Money.of(t.amount).isNegative() ? 'out' : 'in') : null;
    if (line) { t.line = line; t.hint = 'name'; settled++; }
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

/**
 * A file already used for the same month that holds the same amounts at about the
 * same time, whatever the wording: probably the same money seen from two sides (a
 * list of expenses and the bank statement that paid them, for example).
 */
export function sameMoneyIn(ds: TransactionsDataset, rows: ImportedTransaction[], all: TransactionsDataset[]): string | null {
  const month = rows[0]?.date.slice(0, 7);
  return all.find((d) => d !== ds
    && Object.keys(d.filled ?? {}).some((k) => k.startsWith(`${month}|`))
    && rows.some((t) => d.rows.some((o) => o.line !== null && sameMoney(t, o))))?.name ?? null;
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

  const make = (m: PackMonth, line: string, label: string, amount: Money, from: ImportedTransaction[]): FillRow => {
    const payments = from.length;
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
    const twin = inside ? null : sameMoneyIn(ds, from, all);
    if (twin && row.ticked) { row.ticked = false; row.why = `“${twin}” has the same amount: probably the same payment`; }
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
      const row = make(m, l.id, l.label, Money.sum(mine.map((t) => Money.of(t.amount))), mine);
      if (emptied && row.ticked) row.why = 'Its payments moved to another line';
      out.push(row);
    }
    const closing = closings.get(m.month);
    if (closing) {
      const row = make(m, CASH, 'Cash balance (month end)', closing, []);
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
