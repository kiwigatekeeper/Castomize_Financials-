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

/** Lines of account statements. A single sales invoice is not one. */
export function allPayments(datasets: Dataset[]): Payment[] {
  return datasets.filter((d): d is TransactionsDataset => d.kind === 'transactions' && !d.document).flatMap(paymentsOf);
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
  const text = flat(description);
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

/** Payments that could settle a bill, best first. Another currency on the statement means the amount cannot be compared, only the name. */
export function candidates(bill: Bill, payments: Payment[], taken: Set<string>): Candidate[] {
  const amount = Money.of(bill.total).negated();
  const last = bill.due && bill.due > bill.date ? bill.due : bill.date;
  return payments
    .filter((p) => !taken.has(p.key) && !Money.of(p.row.amount).isZero() && Money.of(p.row.amount).isNegative() === amount.isNegative())
    // A payment can come a little before the bill (a deposit, a card booking) and well after it is due.
    .filter((p) => days(bill.date, p.row.date) >= -7 && days(last, p.row.date) <= 90)
    .map((payment) => ({
      payment,
      exact: (payment.file.currency ?? 'SGD') === bill.currency && Money.of(payment.row.amount).equals(amount),
      named: namesSupplier(bill, payment.row.description),
      apart: Math.abs(days(bill.type === 'bill' ? last : bill.date, payment.row.date)),
    }))
    .filter((c) => c.exact || c.named)
    .sort((a, b) => Number(b.exact) - Number(a.exact) || Number(b.named) - Number(a.named) || a.apart - b.apart);
}

/** Payments already explained by another bill. A payment that no longer exists frees its bill. */
export function takenBy(bills: Bill[], except?: Bill): Set<string> {
  return new Set(bills.filter((b) => b !== except && b.paid?.how === 'bank').map((b) => (b.paid as { key: string }).key));
}

export function paymentFor(bill: Bill, payments: Payment[]): Payment | null {
  const paid = bill.paid;
  return paid?.how === 'bank' ? payments.find((p) => p.key === paid.key) ?? null : null;
}

/**
 * Matches the bills that leave no doubt: the exact amount, and a wording that names
 * the supplier, with no second payment like it. Anything less is only proposed.
 * Returns the bills it matched.
 */
export function matchBills(bills: Bill[], payments: Payment[]): Bill[] {
  const open = bills.filter((b) => b.paid === undefined || (b.paid.how === 'bank' && !paymentFor(b, payments)));
  for (const b of open) delete b.paid;
  const done: Bill[] = [];
  for (const b of open) {
    const sure = candidates(b, payments, takenBy(bills)).filter((c) => c.exact && c.named);
    // The same subscription month after month: the closest date decides, if it is clearly closest.
    const [first, second] = sure;
    if (!first || (second && (first.apart > 10 || second.apart - first.apart < 10))) continue;
    // Two open bills after the same payment: a person decides.
    const rival = open.some((o) => o !== b && !o.paid && Money.of(o.total).equals(Money.of(b.total)) && flat(o.supplier) === flat(b.supplier)
      && candidates(o, payments, takenBy(bills)).some((c) => c.exact && c.named && c.payment.key === first.payment.key && c.apart <= first.apart));
    if (rival) continue;
    settle(b, first.payment);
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

export function statusOf(bill: Bill, payments: Payment[], today: string): BillStatus {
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
export function withoutBill(bills: Bill[], payments: Payment[]): Payment[] {
  const taken = takenBy(bills);
  return payments.filter((p) => Money.of(p.row.amount).isNegative() && p.row.line !== null && !taken.has(p.key)).sort((a, b) => b.row.date.localeCompare(a.row.date));
}
