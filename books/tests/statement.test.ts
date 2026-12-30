import { describe, expect, it } from 'vitest';
import type { ManagementPack, TransactionsDataset } from '../src/domain/datasets';
import { billOf, gridOf } from '../src/import/pdf-tables';
import { isAmount, readStatement, statementEnd, type Piece } from '../src/import/statement';
import { gist, lineFromWording, suggestLines } from '../src/reporting/fill';

/** A page written as lines of [x, text]; amounts are placed by their right edge with a negative x. */
type Row = [number, string][];
const page = (rows: Row[], top = 60, step = 12): Piece[] => rows.flatMap((row, i) => row.map(([x, s]) => {
  const w = s.length * 5;
  return { x: x < 0 ? -x - w : x, y: top + i * step, w, h: 9, s };
}));
const read = (...pages: Row[][]) => readStatement(pages.map((p) => page(p)), 'statement.pdf');
const lines = (a: { grid: { rows: unknown[][] } }) => a.grid.rows.slice(1).map((r) => [r[0], r[1], r[3], r[4]]);

const HEAD: Row = [[40, 'Date'], [100, 'Description'], [-400, 'Withdrawals'], [-480, 'Deposits'], [-560, 'Balance']];

describe('reading a statement from the text of a PDF', () => {
  it('follows dates printed once a day, long descriptions and a missing year', () => {
    const [a, ...more] = read([
      [[40, 'OCBC Bank'], [300, 'Account No. 601234567001']], [[300, '16 DEC 2026 TO 14 JAN 2027']], HEAD,
      [[100, 'BALANCE B/F'], [-560, '1,000.00']],
      [[40, '30 DEC'], [100, 'FAST PAYMENT'], [-400, '100.00'], [-560, '900.00']], [[100, 'RESIN SUPPLIER']],
      [[100, 'SERVICE CHARGE'], [-400, '5.50'], [-560, '894.50']],
      [[40, '02 JAN'], [100, 'INWARD GIRO'], [-480, '2,000.00'], [-560, '2,894.50']],
      [[100, 'BALANCE C/F'], [-560, '2,894.50']], [[100, 'Total'], [-400, '105.50'], [-480, '2,000.00']],
    ]);
    expect(more).toEqual([]);
    expect(lines(a!)).toEqual([['2026-12-30', 'FAST PAYMENT RESIN SUPPLIER', '', '100.00'], ['2026-12-30', 'SERVICE CHARGE', '', '5.50'], ['2027-01-02', 'INWARD GIRO', '2000.00', '']]);
    expect(a!.check?.ok).toBe(true);
    expect(a!.title).toBe('OCBC …7001');
  });

  it('goes on over pages whose headings come back, and splits accounts whose balance starts again', () => {
    const [sgd, usd, ...more] = read(
      [HEAD, [[100, 'Balance Brought Forward'], [-560, 'SGD 10.00']], [[40, '01/11/2026'], [100, 'A'], [-480, '5.00'], [-560, '15.00']], [[100, 'Balance Carried Forward'], [-560, '15.00']]],
      [HEAD, [[100, 'Balance Brought Forward'], [-560, 'SGD 15.00']], [[40, '02/11/2026'], [100, 'B'], [-400, '1.00'], [-560, '14.00']], [[100, 'Balance Carried Forward'], [-560, '14.00']],
        HEAD, [[100, 'Balance Brought Forward'], [-560, 'USD 900.00']], [[40, '03/11/2026'], [100, 'C'], [-400, '100.00'], [-560, '800.00']], [[100, 'Balance Carried Forward'], [-560, '800.00']]]);
    expect(more).toEqual([]);
    expect([sgd!.currency, sgd!.grid.rows.length - 1, usd!.currency, usd!.grid.rows.length - 1]).toEqual(['SGD', 2, 'USD', 1]);
    expect(sgd!.check?.ok && usd!.check?.ok).toBe(true);
  });

  it('counts what a card spent as money out, and brackets or CR as money in', () => {
    const [a] = read([
      [[40, 'STATEMENT DATE'], [200, 'PAYMENT DUE DATE'], [400, 'TOTAL CREDIT LIMIT']], [[40, '12-08-2023'], [200, '01-09-2023'], [400, 'S$5,000']],
      [[40, 'TRANSACTION DATE'], [160, 'DESCRIPTION'], [-560, 'AMOUNT (SGD)']],
      [[160, "LAST MONTH'S BALANCE"], [-560, '412.16']], [[40, '02/08'], [160, 'PAYMENT BY INTERNET'], [-560, '(412.16)']], [[40, '03/08'], [160, 'BREAKFAST'], [-560, '4.20']], [[40, '04/08'], [160, 'REFUND'], [-560, '1.20 CR']],
      [[160, 'SUBTOTAL'], [-560, '3.00']],
    ]);
    expect(lines(a!)).toEqual([['2023-08-02', 'PAYMENT BY INTERNET', '412.16', ''], ['2023-08-03', 'BREAKFAST', '', '4.20'], ['2023-08-04', 'REFUND', '1.20', '']]);
    expect(a!.check?.ok).toBe(true);
  });

  it('says where to look when a figure does not follow', () => {
    const [a] = read([HEAD, [[100, 'Opening balance'], [-560, '100.00']], [[40, '1 Nov 2026'], [100, 'A'], [-480, '10.00'], [-560, '110.00']], [[40, '2 Nov 2026'], [100, 'B'], [-480, '10.00'], [-560, '125.00']], [[100, 'Closing balance'], [-560, '125.00']]]);
    expect(a!.check).toMatchObject({ ok: false });
    expect(a!.check!.text).toContain('2026-11-02');
  });

  it('takes the date printed under the description', () => {
    const [a] = read([[[40, 'USD statement']], [[40, 'Description'], [-400, 'Incoming'], [-480, 'Outgoing'], [-560, 'Amount']],
      [[40, 'Client'], [-400, '50.00'], [-560, '150.00']], [[40, '3 November 2026 Transaction: T-2']], [[40, 'Rent'], [-480, '20.00'], [-560, '100.00']], [[40, '1 November 2026 Transaction: T-1']]]);
    expect(lines(a!)).toEqual([['2026-11-03', 'Client', '50.00', ''], ['2026-11-01', 'Rent', '', '20.00']]);
    expect(a!.check?.ok).toBe(true);
  });

  it('does not take a figure inside a description for an amount', () => {
    const [a] = read([HEAD, [[40, '1 Nov 2026'], [100, 'CARD USD 129.00 @ 1.34'], [-400, '173.01'], [-560, '26.99']], [[100, 'FEE INCLUDED 1.00']]]);
    expect(lines(a!)).toEqual([['2026-11-01', 'CARD USD 129.00 @ 1.34 FEE INCLUDED 1.00', '', '173.01']]);
  });

  it('finds nothing in a letter', () => {
    expect(read([[[40, 'Dear customer, your payment of the balance is due on 1 Nov 2026.']], [[40, 'Thank you.']]])).toEqual([]);
  });

  it('knows an amount and the end of a period when it sees one', () => {
    expect(['1,234.56', '(12.00)', 'S$5.00', '-S$1,000.00', '12.00 CR', '34,034.49DR', '1 234,56', '100.00+'].every(isAmount)).toBe(true);
    expect(['12', '20261104-77', '1.3412', 'INV 12.00', '3 Nov'].some(isAmount)).toBe(false);
    expect(statementEnd('Period: 01-Nov-2026 to 30-Nov-2026')).toBe('2026-11-30');
    expect(statementEnd('STATEMENT DATE : 30/11/26')).toBe('2026-11-30');
  });
});

describe('other PDFs', () => {
  it('lines figures up under their periods', () => {
    const g = gridOf([page([[[40, 'P&L']], [[-400, '2025'], [-500, '2024']], [[40, 'Sales'], [-400, '120,400'], [-500, '98,210']], [[40, 'Costs'], [-400, '(60,120)'], [-500, '-']], [[40, 'Profit'], [-400, '60,280'], [-500, '98,210']]])], 'pnl');
    expect(g!.rows).toEqual([['Line', '2025', '2024'], ['Sales', '120,400', '98,210'], ['Costs', '(60,120)', '-'], ['Profit', '60,280', '98,210']]);
  });
  it('drafts an invoice, with the amount due rather than the subtotal', () => {
    const b = billOf([page([[[40, 'Lumen Hosting Pte Ltd'], [380, 'TAX INVOICE']], [[380, 'Invoice number: LCH-20391']], [[380, 'Invoice date: 3 November 2026']], [[380, 'Due date: 17 November 2026']], [[40, 'Bill to']], [[40, 'Acme Casts']],
      [[400, 'Subtotal'], [-560, '500.00']], [[400, 'GST 9%'], [-560, '45.00']], [[400, 'Total due'], [-560, 'S$545.00']]])], 'Acme Casts');
    expect(b).toMatchObject({ own: false, currency: 'SGD', bill: { type: 'bill', supplier: 'Lumen Hosting Pte Ltd', number: 'LCH-20391', date: '2026-11-03', due: '2026-11-17', total: '545.00', gst: '45.00' } });
  });
});

describe('suggesting tracker lines', () => {
  const pack = { currency: 'SGD', months: [{ month: '2026-11', status: 'Open', values: {}, cash: null }], lines: [{ id: 'sales', label: 'Sales', kind: 'revenue' }, { id: 'pay', label: 'Salaries', kind: 'cost' }, { id: 'soft', label: 'Software & subscriptions', kind: 'cost' }, { id: 'legal', label: 'Legal expenses', kind: 'cost' }] } as unknown as ManagementPack;
  const file = (id: string, rows: [string, string, (string | null)?][]): TransactionsDataset => ({ kind: 'transactions', id, name: id, currency: 'SGD', sources: [], importedAt: '', rows: rows.map(([description, amount, line]) => ({ date: '2026-11-05', description, amount, balance: null, category: null, ...(line === undefined ? {} : { line }) })) });

  it('keeps who a payment went to, not how', () => {
    expect(gist('DEBIT CARD PURCHASE 17NOV LUMEN CLOUD HOSTING USD 129.00 @ 1.3412')).toBe('lumen cloud hosting');
    expect(gist('CASH WITHDRAWAL ATM 0042')).toBeNull();
    expect(gist('CHEQUE 000317')).toBeNull();
  });
  it('fills in the same company as last time, and marks it', () => {
    const before = file('oct', [['FAST PAYMENT RESIN SUPPLIER INV 1', '-10', 'legal'], ['TRF TWO WAYS', '-1', 'pay'], ['TRF TWO WAYS 2', '-1', 'soft']]);
    const now = file('nov', [['FAST PAYMENT RESIN SUPPLIER INV 2', '-12'], ['TRF TWO WAYS 3', '-1'], ['INWARD RESIN SUPPLIER', '5']]);
    expect(suggestLines(pack, now, [before, now], false)).toBe(1);
    expect(now.rows.map((r) => [r.line, r.hint])).toEqual([['legal', 'before'], [undefined, undefined], [undefined, undefined]]);
  });
  it('suggests from the wording only when one line fits, and never again once emptied', () => {
    expect(lineFromWording(pack, 'GIRO PAYROLL 4 PAYEES', 'out')).toBe('pay');
    expect(lineFromWording(pack, 'ADOBE SUBSCRIPTION', 'out')).toBe('soft');
    expect(lineFromWording(pack, 'GIRO PAYROLL REFUND', 'in')).toBeNull();
    expect(lineFromWording(pack, 'FAST PAYMENT SOMEONE', 'out')).toBeNull();
    const now = file('nov', [['GIRO PAYROLL', '-12']]);
    now.rows[0]!.hint = 'no';
    expect(suggestLines(pack, now, [now], true)).toBe(0);
  });
});
