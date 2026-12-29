import { beforeEach, describe, expect, it } from 'vitest';
import type { Bill, ImportedTransaction, ManagementPack, TransactionsDataset } from '../src/domain/datasets';
import { Money } from '../src/domain/money';
import { BILL_COLUMNS, buildRequest, readReply } from '../src/import/claude';
import { importManagementPack } from '../src/import/management-pack';
import { readXlsx } from '../src/import/xlsx';
import { allPayments, candidates, duplicateOf, matchBills, namesSupplier, paymentFor, setLine, statusOf, usualLine, withoutBill } from '../src/reporting/bills';
import { applyFill, fillProblem, paymentGroups, planFill, reuseMatches } from '../src/reporting/fill';
import { samplePackWorkbook } from './fixtures/sample-pack';

/** Invented suppliers and figures. */
const tx = (date: string, description: string, amount: string, line?: string | null): ImportedTransaction => ({ date, description, amount, balance: null, category: null, ...(line === undefined ? {} : { line }) });
const file = (id: string, rows: ImportedTransaction[], extra: Partial<TransactionsDataset> = {}): TransactionsDataset => ({ kind: 'transactions', id, name: id, currency: 'SGD', sources: [], importedAt: '', rows, ...extra });
let n = 0;
const bill = (supplier: string, date: string, total: string, extra: Partial<Bill> = {}): Bill => ({ id: `b${++n}`, type: 'receipt', supplier, date, due: null, number: '', what: '', currency: 'SGD', total, gst: null, source: null, addedAt: '', ...extra });
const match = (bills: Bill[], ...files: TransactionsDataset[]) => matchBills(bills, allPayments(files)).length;

describe('finding the payment behind a bill', () => {
  it('matches alone when the amount is exact and the bank names the supplier', () => {
    const bank = file('DBS', [tx('2026-09-12', 'FAST LEXLAW LLP', '-800'), tx('2026-09-12', 'OTHER', '-800')]);
    const b = bill('Lex Law LLP', '2026-09-10', '800.00');
    expect(match([b], bank)).toBe(1);
    expect(paymentFor(b, allPayments([bank]))!.row.description).toBe('FAST LEXLAW LLP');
  });

  it('only proposes when the wording does not name the supplier', () => {
    const bank = file('DBS', [tx('2026-09-12', 'FAST PAYMENT 8841', '-800')]);
    const b = bill('Lex Law LLP', '2026-09-10', '800');
    expect(match([b], bank)).toBe(0);
    expect(candidates(b, allPayments([bank]), new Set()).map((c) => [c.exact, c.named])).toEqual([[true, false]]);
  });

  it('recognises cut and glued names and invoice numbers, not common words', () => {
    const on = (supplier: string, text: string, number = '') => namesSupplier(bill(supplier, '2026-01-01', '1', { number }), text);
    expect(on('Microsoft Pte Ltd', 'MICROSOF*OFFICE 365')).toBe(true);
    expect(on('Tan & Co', 'GIRO TAN SERVICES')).toBe(true);
    expect(on('Resin World', 'PAYNOW REF INV-20391', 'INV-20391')).toBe(true);
    expect(on('Global Services Pte Ltd', 'FAST PAYMENT ABC SERVICES PTE LTD')).toBe(false);
    expect(on('Lex Law', 'FAST PAYMENT', '12')).toBe(false);
  });

  it('gives each of two identical payments its own receipt', () => {
    const bank = file('DBS', [tx('2026-09-12', 'GRAB', '-12'), tx('2026-09-12', 'GRAB', '-12')]);
    const bills = [bill('Grab', '2026-09-12', '12', { number: 'A' }), bill('Grab', '2026-09-12', '12', { number: 'B' })];
    match(bills, bank);
    // Nothing tells them apart, so at most the person decides; never both on one payment.
    const keys = bills.flatMap((b) => (b.paid?.how === 'bank' ? [b.paid.key] : []));
    expect(new Set(keys).size).toBe(keys.length);
    expect(new Set(allPayments([bank]).list.map((p) => p.key)).size).toBe(2);
  });

  it('puts a monthly subscription on the right month', () => {
    const bank = file('Card', [tx('2026-07-03', 'ZOOM.US', '-20'), tx('2026-08-03', 'ZOOM.US', '-20'), tx('2026-09-03', 'ZOOM.US', '-20')]);
    const bills = [bill('Zoom', '2026-09-02', '20'), bill('Zoom', '2026-07-02', '20'), bill('Zoom', '2026-08-02', '20')];
    expect(match(bills, bank)).toBe(3);
    expect(bills.map((b) => paymentFor(b, allPayments([bank]))!.row.date)).toEqual(['2026-09-03', '2026-07-03', '2026-08-03']);
  });

  it('knows a supplier’s refund, and compares amounts only in the same currency', () => {
    const bank = file('DBS', [tx('2026-09-12', 'ACME REFUND', '50'), tx('2026-09-12', 'ACME', '-50')]);
    const credit = bill('Acme', '2026-09-10', '-50');
    match([credit], bank);
    expect(paymentFor(credit, allPayments([bank]))!.row.description).toBe('ACME REFUND');
    const usd = bill('Acme', '2026-09-10', '50', { currency: 'USD' });
    expect(match([usd], bank)).toBe(0);
    expect(candidates(usd, allPayments([bank]), new Set()).map((c) => [c.exact, c.named])).toEqual([[false, true]]);
  });

  it('keeps the person’s own answer, and frees a bill whose statement was deleted', () => {
    const bank = file('DBS', [tx('2026-09-12', 'ACME', '-50')]);
    const no = bill('Acme', '2026-09-10', '50', { paid: { how: 'no' } });
    expect(match([no], bank)).toBe(0);
    const b = bill('Acme', '2026-09-10', '50');
    match([b], bank);
    expect(statusOf(b, allPayments([bank]), '2026-10-01')).toBe('paid');
    expect(statusOf(b, allPayments([]), '2026-10-01')).toBe('not-found');
    match([b]);
    expect(b.paid).toBeUndefined();
  });
});

describe('where a bill stands', () => {
  it('tells late, to pay, and paid without a trace', () => {
    const s = (b: Bill) => statusOf(b, allPayments([]), '2026-10-01');
    expect(s(bill('A', '2026-09-01', '1', { type: 'bill', due: '2026-09-30' }))).toBe('overdue');
    expect(s(bill('A', '2026-09-01', '1', { type: 'bill', due: '2026-10-01' }))).toBe('to-pay');
    expect(s(bill('A', '2026-09-01', '1', { type: 'bill' }))).toBe('to-pay');
    expect(s(bill('A', '2026-09-01', '1'))).toBe('not-found');
    expect(s(bill('A', '2026-09-01', '1', { paid: { how: 'other' } }))).toBe('other');
  });

  it('notices the same document twice, and remembers a supplier’s line', () => {
    const a = bill('Acme Pte. Ltd.', '2026-09-01', '10', { number: 'INV-1', line: 'x' });
    expect(duplicateOf(bill('ACME PTE LTD', '2026-09-05', '10', { number: 'inv 1' }), [a])).toBe(a);
    expect(duplicateOf(bill('Acme Pte Ltd', '2026-09-01', '10', { number: 'INV-2' }), [a])).toBeNull();
    expect(duplicateOf(bill('Acme Pte Ltd', '2026-09-01', '10.00'), [a])).toBe(a);
    expect(usualLine('acme pte ltd', [a])).toBe('x');
  });

  it('lists the payments with no proof, without transfers and money in', () => {
    const bank = file('DBS', [tx('2026-09-01', 'ACME', '-50'), tx('2026-09-02', 'LOAN', '-5', null), tx('2026-09-03', 'CLIENT', '9'), tx('2026-09-04', 'TAXI', '-7')]);
    const bills = [bill('Acme', '2026-09-01', '50')];
    match(bills, bank);
    expect(withoutBill(bills, allPayments([bank])).map((p) => p.row.description)).toEqual(['TAXI']);
  });
});

describe('the Monthly tracker counts the money once', () => {
  let pack: ManagementPack;
  let legal: string;
  let salary: string;
  beforeEach(() => {
    pack = importManagementPack(readXlsx(samplePackWorkbook()), 's.xlsx');
    legal = pack.lines.find((l) => l.label === 'Legal expenses')!.id;
    salary = pack.lines.find((l) => l.label === 'Salary')!.id;
  });
  const sep = () => pack.months.find((m) => m.month === '2026-09')!.values;
  const fill = (d: TransactionsDataset, all: TransactionsDataset[]) => applyFill(pack, d, all, planFill(pack, d, all).flatMap((m) => m.rows).filter((r) => r.ticked).map((r) => ({ row: r, mode: r.mode })));

  it('a bill adds nothing: it only gives its payment a line', () => {
    const bank = file('DBS', [tx('2026-09-12', 'FAST LEXLAW LLP', '-800')]);
    const b = bill('Lex Law LLP', '2026-09-10', '800', { line: legal });
    match([b], bank);
    expect(bank.rows[0]!.line).toBe(legal);
    fill(bank, [bank]);
    expect(Money.of(sep()[legal]!).equals(Money.of('-800'))).toBe(true);
    setLine(b, salary, paymentFor(b, allPayments([bank])));
    expect(bank.rows[0]!.line).toBe(salary);
  });

  it('the same purchase in a list of expenses and in the bank statement is not ticked twice', () => {
    const bank = file('DBS', [tx('2026-09-12', 'FAST LEXLAW LLP', '-800', legal)]);
    const expenses = file('Expenses', [tx('2026-09-10', 'Lex Law, contract review', '-800', legal)]);
    const all = [bank, expenses];
    fill(bank, all);
    const row = planFill(pack, expenses, all)[0]!.rows[0]!;
    expect([row.ticked, row.why]).toEqual([false, '“DBS” has the same amount: probably the same payment']);
    fill(expenses, all);
    expect(Money.of(sep()[legal]!).equals(Money.of('-800'))).toBe(true);
    // Also when it was given another line there.
    expenses.rows[0]!.line = salary;
    expect(planFill(pack, expenses, all)[0]!.rows[0]!.ticked).toBe(false);
  });

  it('a sales invoice never fills the tracker', () => {
    const sale = file('Invoice', [tx('2026-09-10', 'Clinic, 20 casts', '900')], { document: true });
    expect(fillProblem(pack, sale)).toBe('document');
    expect(allPayments([sale]).list).toEqual([]);
  });

  it('vague wording with two receipts keeps its two lines, and teaches nothing for later', () => {
    const bank = file('DBS', [tx('2026-09-12', 'FAST PAYMENT', '-800', legal), tx('2026-09-13', 'FAST PAYMENT', '-90', salary)]);
    expect(paymentGroups(pack, bank).map((g) => [g.rows.length, g.line])).toEqual([[1, legal], [1, salary]]);
    const next = file('Oct', [tx('2026-09-20', 'FAST PAYMENT', '-1')]);
    expect(reuseMatches(pack, next, [bank, next])).toBe(0);
  });
});

describe('reading bills with Claude', () => {
  const answer = (o: object) => ({ text: JSON.stringify({ title: 'Receipts', currency: 'SGD', notes: '', ...o }), stopReason: 'end_turn', inputTokens: 1, outputTokens: 1 });

  it('turns each row into a bill, and leaves what it cannot read empty', () => {
    const read = readReply(answer({
      kind: 'bill', columns: BILL_COLUMNS,
      rows: [['bill', 'Lex Law LLP', '2026-09-10', '2026-10-10', 'INV-9', 'Contract review', '66.06', '800.00'], ['receipt', 'Grab', 'unclear', '', '', 'Taxi', '99', '12.40'], ['receipt', 'Acme', '2026-09-01', '', 'CN-1', 'Refund', '', '-50']],
    }));
    expect(read.kind).toBe('bill');
    expect(read.bills[0]).toMatchObject({ type: 'bill', supplier: 'Lex Law LLP', date: '2026-09-10', due: '2026-10-10', number: 'INV-9' });
    expect([read.bills[0]!.total, read.bills[0]!.gst].map(Number)).toEqual([800, 66.06]);
    expect(read.bills[1]).toMatchObject({ type: 'receipt', date: '', due: null, gst: null }); // GST above the total is a misreading
    expect(Number(read.bills[2]!.total)).toBe(-50);
    expect(() => readReply(answer({ kind: 'bill', columns: ['A'], rows: [['x']] }))).toThrow(/lay out this bill/);
  });

  it('sends the company’s name only when there is one', () => {
    const text = (company?: string) => (buildRequest('claude-sonnet-5-6', { name: 'a.pdf', mediaType: 'application/pdf', base64: '', company }) as any).messages[0].content[1].text as string;
    expect(text('Acme Casts')).toContain('The company is "Acme Casts".');
    expect(text()).not.toContain('The company is');
  });
});
