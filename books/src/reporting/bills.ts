import type { Bill, Dataset, ImportedTransaction, TransactionsDataset } from '../domain/datasets';
import { Money } from '../domain/money';

/**
 * Bills and receipts, and the bank payment behind each one. A bill explains a
 * payment and says which line it belongs to; the amount itself comes only from the
 * statement, so the same money is never counted twice.
 */

const DAY = 86_400_000;
const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);
const flat = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim();

// ---------- payments of the imported statements ----------

export interface Payment { key: string; file: TransactionsDataset; row: ImportedTransaction }

/**
 * Every line of a statement with a name of its own, made from the file, date, amount
 * and wording. Two identical lines get a number, so each can have its own receipt.
 */
export function paymentsOf(file: TransactionsDataset): Payment[] {
  const seen = new Map<string, number>();
  return file.rows.map((row) => {
    const base = `${file.id}|${row.date}|${Money.of(row.amount).toString()}|${flat(row.description)}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { key: `${base}|${n}`, file, row };
  });
}

const cents = (amount: string | Money) => (typeof amount === 'string' ? Money.of(amount) : amount).round().toString();

/** Payments laid out so that years of them can be searched quickly: by name, by exact amount, and by date. */
export class Payments {
  /** In date order. */
  readonly list: Payment[];
  private byKey = new Map<string, Payment>();
  private byAmount = new Map<string, Payment[]>();
  private words = new Map<Payment, string>();

  constructor(files: TransactionsDataset[]) {
    this.list = files.flatMap(paymentsOf).sort((a, b) => a.row.date.localeCompare(b.row.date));
    for (const p of this.list) {
      this.byKey.set(p.key, p);
      const c = cents(p.row.amount);
      const same = this.byAmount.get(c);
      if (same) same.push(p); else this.byAmount.set(c, [p]);
    }
  }

  get(key: string): Payment | null { return this.byKey.get(key) ?? null; }
  withAmount(amount: Money): Payment[] { return this.byAmount.get(cents(amount)) ?? []; }

  /** Dates included. The list is in date order, so the first one is found by halving. */
  between(from: string, to: string): Payment[] {
    let low = 0;
    let high = this.list.length;
    while (low < high) { const mid = (low + high) >> 1; if (this.list[mid]!.row.date < from) low = mid + 1; else high = mid; }
    let end = low;
    while (end < this.list.length && this.list[end]!.row.date <= to) end++;
    return this.list.slice(low, end);
  }

  text(p: Payment): string {
    let t = this.words.get(p);
    if (t === undefined) this.words.set(p, t = flat(p.row.description));
    return t;
  }
}

/** Lines of account statements. A single sales invoice is not one. */
export function allPayments(datasets: Dataset[]): Payments {
  return new Payments(datasets.filter((d): d is TransactionsDataset => d.kind === 'transactions' && !d.document));
}

export function billsByPayment(bills: Bill[]): Map<string, Bill[]> {
  const map = new Map<string, Bill[]>();
  for (const b of bills) if (b.paid?.how === 'bank') map.set(b.paid.key, [...(map.get(b.paid.key) ?? []), b]);
  return map;
}

/** Same amount in the same direction within a few days. */
export function sameMoney(a: ImportedTransaction, b: ImportedTransaction): boolean {
  return Math.abs(days(a.date, b.date)) <= 10 && Money.of(a.amount).equals(Money.of(b.amount));
}

// ---------- which payment settled a bill? ----------

/** Words too common in bank lines and company names to recognise anyone by. */
const COMMON = new Set(['pte', 'ltd', 'llp', 'llc', 'inc', 'sdn', 'bhd', 'co', 'company', 'corp', 'limited', 'private', 'the', 'and', 'of', 'for',
  'singapore', 'sg', 'sgp', 'asia', 'pacific', 'international', 'intl', 'global', 'group', 'holdings', 'services', 'service', 'payment', 'fast', 'giro', 'paynow', 'transfer', 'invoice', 'inv', 'bill', 'card', 'visa', 'mastercard', 'nets', 'debit', 'purchase', 'pos']);

/** Does the bank's wording name this supplier, or quote the bill's number? */
export function namesSupplier(bill: Bill, description: string): boolean {
  return namedIn(bill, flat(description));
}

function namedIn(bill: Bill, text: string): boolean {
  const squeezed = text.replace(/ /g, '');
  const number = flat(bill.number).replace(/ /g, '');
  if (number.length >= 4 && /\d/.test(number) && squeezed.includes(number)) return true;
  const words = text.split(' ');
  const name = flat(bill.supplier).split(' ').filter((w) => !COMMON.has(w) && !/^\d+$/.test(w));
  // Banks cut and glue names: "LEXLAW" for Lex Law, "MICROSOF*OFFICE" for Microsoft.
  const glued = name.join('');
  if (glued.length >= 5 && squeezed.includes(glued)) return true;
  return name.some((w) => (w.length >= 3 && words.includes(w)) || (w.length >= 5 && squeezed.includes(w.slice(0, Math.max(5, w.length - 2)))));
}

export interface Candidate { payment: Payment; exact: boolean; named: boolean; apart: number }

const shift = (iso: string, by: number) => new Date(Date.parse(iso) + by * DAY).toISOString().slice(0, 10);

/**
 * Payments that could settle a bill, best first. Another currency on the statement means
 * the amount cannot be compared, only the name. exactOnly skips payments of other amounts.
 */
export function candidates(bill: Bill, payments: Payments, taken: Set<string>, exactOnly = false): Candidate[] {
  const amount = Money.of(bill.total).negated();
  const last = bill.due && bill.due > bill.date ? bill.due : bill.date;
  // A payment can come a little before the bill (a deposit, a card booking) and well after it is due.
  const from = shift(bill.date, -7);
  const to = shift(last, 90);
  const sign = amount.isNegative();
  return (exactOnly ? payments.withAmount(amount).filter((p) => p.row.date >= from && p.row.date <= to) : payments.between(from, to))
    .filter((p) => !taken.has(p.key) && p.row.amount.startsWith('-') === sign && !Money.of(p.row.amount).isZero())
    .map((payment) => ({
      payment,
      exact: (payment.file.currency ?? 'SGD') === bill.currency && Money.of(payment.row.amount).equals(amount),
      named: namedIn(bill, payments.text(payment)),
      apart: Math.abs(days(bill.type === 'bill' ? last : bill.date, payment.row.date)),
    }))
    .filter((c) => c.exact || c.named)
    .sort((a, b) => Number(b.exact) - Number(a.exact) || Number(b.named) - Number(a.named) || a.apart - b.apart);
}

/** Payments already explained by another bill. A payment that no longer exists frees its bill. */
export function takenBy(bills: Bill[], except?: Bill): Set<string> {
  return new Set(bills.filter((b) => b !== except && b.paid?.how === 'bank').map((b) => (b.paid as { key: string }).key));
}

export function paymentFor(bill: Bill, payments: Payments): Payment | null {
  return bill.paid?.how === 'bank' ? payments.get(bill.paid.key) : null;
}

/**
 * Matches the bills that leave no doubt: the exact amount, and a wording that names
 * the supplier, with no second payment like it. Anything less is only proposed.
 * Returns the bills it matched.
 */
export function matchBills(bills: Bill[], payments: Payments): Bill[] {
  const open = bills.filter((b) => b.paid === undefined || (b.paid.how === 'bank' && !paymentFor(b, payments)));
  for (const b of open) delete b.paid;
  const done: Bill[] = [];
  const taken = takenBy(bills);
  const twins = new Map<string, Bill[]>();
  const twinKey = (b: Bill) => `${cents(b.total)}|${flat(b.supplier)}`;
  for (const b of open) twins.set(twinKey(b), [...(twins.get(twinKey(b)) ?? []), b]);
  for (const b of open) {
    const sure = candidates(b, payments, taken, true).filter((c) => c.exact && c.named);
    // The same subscription month after month: the closest date decides, if it is clearly closest.
    const [first, second] = sure;
    if (!first || (second && (first.apart > 10 || second.apart - first.apart < 10))) continue;
    // Two open bills after the same payment: a person decides.
    const rival = twins.get(twinKey(b))!.some((o) => o !== b && !o.paid
      && candidates(o, payments, taken, true).some((c) => c.exact && c.named && c.payment.key === first.payment.key && c.apart <= first.apart));
    if (rival) continue;
    settle(b, first.payment);
    taken.add(first.payment.key);
    done.push(b);
  }
  return done;
}

/** Links a bill to its payment. Whichever of the two has a line gives it to the other. */
export function settle(bill: Bill, payment: Payment): void {
  bill.paid = { how: 'bank', key: payment.key };
  if (payment.row.line === undefined && bill.line !== undefined) payment.row.line = bill.line;
  else if (payment.row.line !== undefined) bill.line = payment.row.line;
}

/** Changes the line of a bill, and of the payment it explains. */
export function setLine(bill: Bill, line: string | null | undefined, payment: Payment | null): void {
  for (const x of payment ? [bill, payment.row] : [bill]) { if (line === undefined) delete x.line; else x.line = line; }
}

// ---------- where each bill stands ----------

export type BillStatus = 'paid' | 'other' | 'overdue' | 'to-pay' | 'not-found';

export function statusOf(bill: Bill, payments: Payments, today: string): BillStatus {
  if (paymentFor(bill, payments)) return 'paid';
  if (bill.paid?.how === 'other') return 'other';
  if (bill.type === 'receipt') return 'not-found';
  return bill.due && bill.due < today ? 'overdue' : 'to-pay';
}

/** A bill already here that looks like the same document. */
export function duplicateOf(bill: Bill, bills: Bill[]): Bill | null {
  const number = flat(bill.number);
  return bills.find((b) => b.id !== bill.id && flat(b.supplier) === flat(bill.supplier)
    && (number && flat(b.number) ? flat(b.number) === number : b.date === bill.date && Money.of(b.total).equals(Money.of(bill.total)))) ?? null;
}

/** The line given to this supplier last time. */
export function usualLine(supplier: string, bills: Bill[]): string | null | undefined {
  return [...bills].filter((b) => b.line !== undefined && flat(b.supplier) === flat(supplier)).sort((a, b) => a.date.localeCompare(b.date)).at(-1)?.line;
}

/** Money that left an account with no bill or receipt behind it. Transfers and loans don't need one. */
export function withoutBill(bills: Bill[], payments: Payments): Payment[] {
  const taken = takenBy(bills);
  return payments.list.filter((p) => p.row.line !== null && !taken.has(p.key) && Money.of(p.row.amount).isNegative()).reverse();
}

/** A bill or receipt with nothing in it yet. */
export const newBill = (from: Partial<Bill> = {}): Bill => ({
  id: `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
  type: 'receipt', supplier: '', date: '', due: null, number: '', what: '', currency: 'SGD', total: '', gst: null, source: null, addedAt: new Date().toISOString(), ...from,
});
