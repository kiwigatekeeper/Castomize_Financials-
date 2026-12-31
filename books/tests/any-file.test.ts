import { describe, expect, it } from 'vitest';
import {
  gridFromCsv, guessLayout, isPeriodLabel, layoutSignature, mergeTransactions, parseAmount, parseDate, periodMonths, readTable, readTransactions,
  type Grid,
} from '../src/import/any';
import { parseCsv } from '../src/import/csv';

// All figures below are invented.

describe('finding the heading row', () => {
  it('does not take amounts for Excel dates', () => {
    const rows: Grid['rows'] = [['Acme (invented)', null, null], ['', 'FY2024', 'FY2025'], ['Revenue', 410000, 655000], [null, null, null], ['Grants', 40000, 25000], ['Staff', -210000, -300000], ['Rent', -36000, -42000], ['Audit', -9000, -12000]];
    expect(guessLayout([{ name: 'P&L', rows }])).toMatchObject({ headerRow: 1, kind: 'table', labelCol: 0, periodCols: [1, 2] });
  });
  it('still knows a row of month dates', () => {
    const rows: Grid['rows'] = [['Tracker', null, null, null], ['S$', 46296, 46327, 46357], ['Sales', 10, 20, 30], ['Rent', -1, -1, -1]];
    expect(guessLayout([{ name: 'M', rows }]).headerRow).toBe(1);
  });
});

describe('reading CSV text', () => {
  it('handles quotes, commas inside quotes, doubled quotes and line breaks', () => {
    expect(parseCsv('a,b,c\n"1,5","say ""hi""","two\nlines"\n')).toEqual([['a', 'b', 'c'], ['1,5', 'say "hi"', 'two\nlines']]);
  });
  it('finds semicolon and tab separators, and drops a byte-order mark', () => {
    expect(parseCsv('\uFEFFDate;Libellé;Montant\n01/10/2026;Café;-3,50\n02/10/2026;Virement;100,00')[1]).toEqual(['01/10/2026', 'Café', '-3,50']);
    expect(parseCsv('x\ty\n1\t2')).toEqual([['x', 'y'], ['1', '2']]);
  });
});

describe('dates and amounts written in many ways', () => {
  it('reads common date formats, day first by default', () => {
    expect(parseDate('2026-10-03')).toBe('2026-10-03');
    expect(parseDate('03/10/2026')).toBe('2026-10-03');
    expect(parseDate('03/10/2026', false)).toBe('2026-03-10');
    expect(parseDate('25/12/26')).toBe('2026-12-25');
    expect(parseDate('10/25/2026')).toBe('2026-10-25'); // impossible day-first, so month first
    expect(parseDate('1 Oct 2026')).toBe('2026-10-01');
    expect(parseDate('01-Oct-26')).toBe('2026-10-01');
    expect(parseDate('Oct 1, 2026')).toBe('2026-10-01');
    expect(parseDate(46296)).toBe('2026-10-01');
    expect(parseDate(46296, true, false)).toBeNull();
    expect(parseDate('31/02/2026')).toBeNull();
    expect(parseDate('Grab ride')).toBeNull();
  });
  it('reads amounts with signs, brackets, symbols, DR/CR and decimal commas', () => {
    expect(parseAmount('1,234.56')).toBe('1234.56');
    expect(parseAmount('(1,234.56)')).toBe('-1234.56');
    expect(parseAmount('-12.5')).toBe('-12.50');
    expect(parseAmount('S$ 2,000')).toBe('2000.00');
    expect(parseAmount('45.00 DR')).toBe('-45.00');
    expect(parseAmount('45.00 CR')).toBe('45.00');
    expect(parseAmount('1.234,56')).toBe('1234.56');
    expect(parseAmount('-3,50')).toBe('-3.50');
    expect(parseAmount('1,234,567')).toBe('1234567.00');
    expect(parseAmount(1234.5600000001)).toBe('1234.56');
    expect(parseAmount('')).toBeNull();
    expect(parseAmount('-')).toBeNull();
    expect(parseAmount('Salary October')).toBeNull();
  });
  it('recognises period headings and their length', () => {
    for (const p of ['2025', 'FY24', 'FY2025A', 'Q3 2026', 'Oct 2026', '2026-10']) expect(isPeriodLabel(p)).toBe(true);
    expect(isPeriodLabel('Description')).toBe(false);
    expect([periodMonths('FY2025'), periodMonths('Q3 2026'), periodMonths('Oct 2026'), periodMonths('H1 2026')]).toEqual([12, 3, 1, 6]);
  });
});

describe('guessing a bank statement', () => {
  // A bank export with account details above the table, money in and out in two columns, newest first.
  const csv = [
    'Account Details For:,Business Account 123-456',
    'Statement as at:,31 Dec 2026',
    '',
    'Transaction Date,Reference,Debit Amount,Credit Amount,Transaction Ref1,Running Balance',
    '15 Dec 2026,ICT,,"5,000.00",Invoice 42 paid,"12,300.00"',
    '10 Dec 2026,POS,45.20,,GRAB *RIDE,"7,300.00"',
    '02 Dec 2026,GIRO,"1,200.00",,Office rent December,"7,345.20"',
  ].join('\n');
  const grid = gridFromCsv(csv, 'statement.csv');

  it('finds the table under the header lines and what each column holds', () => {
    const g = guessLayout([grid]);
    expect(g.kind).toBe('transactions');
    expect(g.headerRow).toBe(3);
    expect(g.roles).toEqual(['date', 'ignore', 'out', 'in', 'description', 'balance']);
  });

  it('reads the lines in date order, money in positive and money out negative', () => {
    const g = guessLayout([grid]);
    const { rows, skipped } = readTransactions(grid, g.headerRow, g.roles, g.dayFirst);
    expect(skipped).toBe(0);
    expect(rows.map((r) => [r.date, r.amount, r.description, r.balance])).toEqual([
      ['2026-12-02', '-1200.00', 'Office rent December', '7345.20'],
      ['2026-12-10', '-45.20', 'GRAB *RIDE', '7300.00'],
      ['2026-12-15', '5000.00', 'Invoice 42 paid', '12300.00'],
    ]);
  });

  it('handles one amount column with a DR/CR marker, and Excel date numbers', () => {
    const g: Grid = {
      name: 'Sheet1', rows: [
        ['Date', 'Narration', 'Amount', 'Dr/Cr', 'Category'],
        [46296, 'Client payment', 800, 'CR', 'Sales'],
        [46297, 'Software', 120.5, 'DR', 'IT'],
      ],
    };
    const guess = guessLayout([g]);
    expect(guess.roles).toEqual(['date', 'description', 'amount', 'sign', 'category']);
    const { rows } = readTransactions(g, guess.headerRow, guess.roles, guess.dayFirst);
    expect(rows.map((r) => [r.date, r.amount, r.category])).toEqual([['2026-10-01', '800.00', 'Sales'], ['2026-10-02', '-120.50', 'IT']]);
  });

  it('adds a new statement to an old one without counting the overlap twice', () => {
    const g = guessLayout([grid]);
    const { rows } = readTransactions(grid, g.headerRow, g.roles, g.dayFirst);
    const next = [...rows.slice(1), { date: '2026-12-20', description: 'Bank fee', amount: '-10.00', balance: null, category: null }];
    const merged = mergeTransactions(rows, next);
    expect([merged.added, merged.duplicates, merged.rows.length]).toEqual([1, 2, 4]);
  });

  it('gives the same signature to files with the same headings', () => {
    const other = gridFromCsv(csv.replace('5,000.00', '9,000.00'), 'january.csv');
    expect(layoutSignature(other, 3)).toBe(layoutSignature(grid, 3));
  });
});

describe('guessing a table of figures by period', () => {
  it('reads an outside P&L: one column of labels, one column per year', () => {
    const g: Grid = {
      name: 'P&L', rows: [
        ['Acme Ltd - Profit and loss', null, null, null],
        [null, null, null, null],
        ['Line item', 'FY2023', 'FY2024', 'FY2025'],
        ['Revenue', 1000, 2500, '4,000'],
        ['Cost of sales', -400, -900, '(1,500)'],
        ['Notes', null, null, null],
        ['Gross profit', 600, 1600, 2500],
      ],
    };
    const guess = guessLayout([g]);
    expect([guess.kind, guess.headerRow, guess.labelCol, guess.periodCols]).toEqual(['table', 2, 0, [1, 2, 3]]);
    const t = readTable(g, guess.headerRow, guess.labelCol, guess.periodCols);
    expect(t.periods.map((p) => [p.label, p.months])).toEqual([['FY2023', 12], ['FY2024', 12], ['FY2025', 12]]);
    expect(t.lines.map((l) => [l.id, l.values.p2])).toEqual([['revenue', '4000.00'], ['cost-of-sales', '-1500.00'], ['gross-profit', '2500.00']]);
    expect(t.skipped).toBe(1);
  });

  it('reads months written as Excel dates in the headings', () => {
    const g: Grid = { name: 'Budget', rows: [['Budget', 46023, 46054], ['Marketing', -500, -600], ['Salaries', -9000, -9000]] };
    const guess = guessLayout([g]);
    const t = readTable(g, guess.headerRow, guess.labelCol, guess.periodCols);
    expect(t.periods.map((p) => [p.label, p.months])).toEqual([['Jan 2026', 1], ['Feb 2026', 1]]);
  });
});

describe('currency of an imported file', () => {
  it('spots euro files by symbol or decimal commas, and defaults to SGD', async () => {
    const { guessCurrency } = await import('../src/import/any');
    expect(guessCurrency(gridFromCsv('Date;Libellé;Montant\n03/12/2026;Café;-3,50\n05/12/2026;Client;1.250,00\n09/12/2026;Logiciel;-29,99', 'e.csv'))).toBe('EUR');
    expect(guessCurrency(gridFromCsv('Date,Item,Amount (USD)\n2026-12-01,Ads,-50', 'u.csv'))).toBe('USD');
    expect(guessCurrency(gridFromCsv('Date,Item,Amount\n2026-12-01,Ads,-50', 's.csv'))).toBe('SGD');
  });
});
