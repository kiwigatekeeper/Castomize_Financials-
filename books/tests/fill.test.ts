import { beforeEach, describe, expect, it } from 'vitest';
import type { ImportedTransaction, ManagementPack, TransactionsDataset } from '../src/domain/datasets';
import { Money } from '../src/domain/money';
import { mergeTransactions } from '../src/import/any';
import { buildMatchRequest, readMatches, type LineForClaude } from '../src/import/claude';
import { importManagementPack } from '../src/import/management-pack';
import { readXlsx } from '../src/import/xlsx';
import { after, applyFill, CASH, checkBalances, fillProblem, paymentGroups, planFill, reuseMatches, sharedLines, type FillRow } from '../src/reporting/fill';
import { tracker } from '../src/reporting/management';
import { samplePackWorkbook } from './fixtures/sample-pack';

/** Invented figures. The sample tracker has Jul (closed), Aug (open, partly filled) and Sep 2026 (empty). */
let pack: ManagementPack;
const id = (label: string) => pack.lines.find((l) => l.label === label)!.id;
const tx = (date: string, description: string, amount: string, balance: string | null = null, line?: string | null): ImportedTransaction =>
  ({ date, description, amount, balance, category: null, ...(line === undefined ? {} : { line }) });
const file = (rows: ImportedTransaction[], extra: Partial<TransactionsDataset> = {}): TransactionsDataset =>
  ({ kind: 'transactions', id: 'd1', name: 'Bank', currency: 'SGD', sources: ['sep.pdf'], importedAt: '', rows, ...extra });
const rowsOf = (ds: TransactionsDataset, all = [ds]) => planFill(pack, ds, all).flatMap((m) => m.rows);
const row = (ds: TransactionsDataset, line: string, all = [ds], month = '2026-09') => rowsOf(ds, all).find((r) => r.line === line && r.month === month)!;
const put = (ds: TransactionsDataset, rows: FillRow[], all = [ds], mode?: 'replace' | 'add') => applyFill(pack, ds, all, rows.map((r) => ({ row: r, mode: mode ?? r.mode })));
const sep = () => pack.months.find((m) => m.month === '2026-09')!;
const eq = (v: string | null | undefined, n: string) => expect(v != null && Money.of(v).equals(Money.of(n)), `${v} should be ${n}`).toBe(true);

let september: TransactionsDataset;
beforeEach(() => {
  pack = importManagementPack(readXlsx(samplePackWorkbook()), 'sample.xlsx');
  september = file([
    tx('2026-09-02', 'INV 88 ATLANTIS CLINIC', '9000.10', '79000.10', id('Sales')),
    tx('2026-09-09', 'INV 91 ATLANTIS CLINIC', '3000.20', '82000.30', id('Sales')),
    tx('2026-09-25', 'PAYROLL SEP', '-15000.00', '67000.30', id('Salary')),
    tx('2026-09-28', 'CARD REPAYMENT', '-500.00', '66500.30', null),
    tx('2026-09-29', 'FAST TRANSFER', '-120.00', '66380.30'),
  ]);
});

describe('can this file fill the tracker?', () => {
  it('says why not', () => {
    expect(fillProblem(pack, september)).toBeNull();
    expect(fillProblem(null, september)).toBe('no-pack');
    expect(fillProblem({ ...pack, months: [] }, september)).toBe('no-months');
    expect(fillProblem(pack, { ...september, currency: 'USD' })).toBe('currency');
    expect(fillProblem(pack, file([tx('2025-01-02', 'OLD', '1')]))).toBe('other-months');
  });
});

describe('the monthly sums', () => {
  it('adds exact cents, and leaves out what is not income or a cost, or not decided', () => {
    const [m] = planFill(pack, september, [september]);
    expect(m!.rows.map((r) => r.label)).toEqual(['Sales', 'Salary', 'Cash balance (month end)']);
    eq(row(september, id('Sales')).amount.toString(), '12000.30');
    eq(row(september, id('Salary')).amount.toString(), '-15000');
    expect([m!.undecided, m!.leftOut]).toEqual([1, 1]);
    expect(m!.rows.every((r) => r.ticked)).toBe(true);
  });

  it('writes the ticked figures and nothing else, and the tracker totals follow', () => {
    const before = structuredClone(pack);
    put(september, rowsOf(september).filter((r) => r.line !== CASH));
    eq(sep().values[id('Sales')], '12000.30');
    eq(sep().values[id('Salary')], '-15000');
    expect(sep().cash).toBeNull();
    expect(sep().status).toBe('Open');
    expect(pack.months.slice(0, 2)).toEqual(before.months.slice(0, 2));
    expect({ ...pack, months: [] }).toEqual({ ...before, months: [] });
    eq(tracker(pack).result.byMonth[2]!.toString(), '-2999.70');
  });

  it('never proposes to overwrite a typed figure or a closed month by itself', () => {
    const ds = file([tx('2026-07-05', 'A', '10', null, id('Sales')), tx('2026-08-05', 'A', '10', null, id('Sales'))]);
    const [jul, aug] = rowsOf(ds);
    expect([jul!.ticked, jul!.why]).toEqual([false, 'Month closed']);
    expect([aug!.ticked, aug!.mode, aug!.why]).toEqual([false, 'replace', 'There is already a figure']);
    eq(after(aug!, 'replace').toString(), '10');
    eq(after(aug!, 'add').toString(), '15010');
  });
});

describe('the same money is never counted twice', () => {
  it('opened again, a file has nothing left to put in', () => {
    put(september, rowsOf(september));
    for (const r of rowsOf(september)) {
      expect([r.ticked, r.why]).toEqual([false, 'Already in the tracker']);
      expect(after(r, 'add').equals(r.current!)).toBe(true);
    }
  });

  it('later lines of the same file only add what is new', () => {
    put(september, rowsOf(september));
    september.rows = mergeTransactions(september.rows, [
      tx('2026-09-09', 'INV 91 ATLANTIS CLINIC', '3000.20', '82000.30'),
      tx('2026-09-30', 'INV 95 ATLANTIS CLINIC', '100', '66480.30', id('Sales')),
    ]).rows;
    const r = row(september, id('Sales'));
    expect([r.mode, r.ticked]).toEqual(['add', true]);
    eq(after(r, r.mode).toString(), '12100.30');
  });

  it('a second account is added to the first, and either can be opened again safely', () => {
    const card = file([tx('2026-09-12', 'CONTRACTOR', '-800', null, id('Salary'))], { id: 'd2', name: 'Card' });
    const all = [september, card];
    put(september, rowsOf(september, all), all);
    const r = row(card, id('Salary'), all);
    expect([r.mode, r.ticked]).toEqual(['add', true]);
    put(card, [r], all);
    eq(sep().values[id('Salary')], '-15800');
    for (const d of all) expect(row(d, id('Salary'), all).why).toBe('Already in the tracker');
  });

  it('the same statement imported twice is noticed and not ticked', () => {
    const twin = file(structuredClone(september.rows), { id: 'd2', name: 'Bank again' });
    const all = [september, twin];
    put(september, rowsOf(september, all), all);
    expect(sharedLines(twin, all)).toEqual({ name: 'Bank', count: 5 });
    expect(rowsOf(twin, all).some((r) => r.ticked)).toBe(false);
  });

  it('a payment moved to another line leaves the first one', () => {
    put(september, rowsOf(september));
    september.rows.find((t) => t.description === 'PAYROLL SEP')!.line = id('Legal expenses');
    const old = row(september, id('Salary'));
    expect([old.ticked, old.why]).toEqual([true, 'Its payments moved to another line']);
    put(september, rowsOf(september).filter((r) => r.ticked));
    eq(sep().values[id('Salary')], '0');
    eq(sep().values[id('Legal expenses')], '-15000');
    expect(rowsOf(september).some((r) => r.line === id('Salary'))).toBe(false);
  });

  it('a figure changed by hand afterwards is treated as typed, not as this file’s', () => {
    put(september, rowsOf(september));
    sep().values[id('Sales')] = '500';
    const r = row(september, id('Sales'));
    expect([r.inside, r.ticked, r.why]).toEqual([null, false, 'There is already a figure']);
  });
});

describe('the running balance', () => {
  it('confirms figures that follow, also when only some lines print a balance', () => {
    expect(checkBalances(september.rows)).toEqual({ checked: 4, breaks: [] });
    september.rows[1]!.balance = null;
    expect(checkBalances(september.rows)).toEqual({ checked: 3, breaks: [] });
  });

  it('points at a misread amount, and then does not propose the cash balance', () => {
    september.rows[2]!.amount = '-1500.00';
    expect(checkBalances(september.rows).breaks.map((t) => t.description)).toEqual(['PAYROLL SEP']);
    expect(row(september, CASH).ticked).toBe(false);
  });

  it('does not take the balance of a half-finished month as month-end cash', () => {
    const r = row(file([tx('2026-09-02', 'A', '1', '10', id('Sales')), tx('2026-09-14', 'B', '1', '11', id('Sales'))]), CASH);
    expect([r.ticked, r.why]).toEqual([false, 'Last line is 14 days into the month']);
  });
});

describe('payments by wording', () => {
  it('groups the same wording, and reuses what was decided before', () => {
    const next = file([tx('2026-09-26', 'payroll  sep', '-1'), tx('2026-09-27', 'PAYROLL SEP', '-2'), tx('2026-09-27', 'PAYROLL SEP', '3')], { id: 'd3' });
    expect(paymentGroups(pack, next).map((g) => [g.direction, g.rows.length, g.line])).toEqual([['out', 2, undefined], ['in', 1, undefined]]);
    expect(reuseMatches(pack, next, [september, next])).toBe(2);
    expect(paymentGroups(pack, next).map((g) => g.line)).toEqual([id('Salary'), undefined]);
  });

  it('forgets a match to a line the tracker no longer has', () => {
    pack.lines = pack.lines.filter((l) => l.label !== 'Salary');
    expect(paymentGroups(pack, september).find((g) => g.description === 'PAYROLL SEP')!.line).toBeUndefined();
  });
});

describe('matching with Claude', () => {
  const lines: LineForClaude[] = [{ id: 'sales', label: 'Sales', kind: 'revenue', group: 'Commercial' }, { id: 'salary', label: 'Salary', kind: 'cost', group: 'People' }];
  const answer = (o: unknown) => ({ text: JSON.stringify(o), stopReason: 'end_turn', inputTokens: 1, outputTokens: 1 });

  it('sends the payments and the names of the lines, and no figure of the tracker', () => {
    const real = pack.lines.map((l) => ({ id: l.id, label: l.label, kind: l.kind, group: l.costCategory }));
    const body = JSON.stringify(buildMatchRequest('claude-sonnet-5-6', real, [{ description: 'PAYROLL SEP', direction: 'out', entries: [{ date: '2026-09-25', amount: '15000.00' }] }]));
    expect(body).toContain('L3 | cost | Cost of Goods Sold | Direct Costs');
    expect(body).toContain('1 | money out | PAYROLL SEP | 2026-09-25 15000.00');
    for (const secret of ['60000', '90000', '40000', '12000', '80000', 'Acme', 'Atlantis']) expect(body).not.toContain(secret);
    for (const k of ['temperature', 'tool_choice', 'tools']) expect(JSON.parse(body)).not.toHaveProperty(k);
  });

  it('puts the answers back in order and leaves the doubtful ones to the person', () => {
    const r = readMatches(answer({
      matches: [{ payment: 2, line: 'L2' }, { payment: 1, line: 'L1' }, { payment: 3, line: 'none' }, { payment: 4, line: 'unsure' }, { payment: 5, line: 'L9' }, { payment: 6, line: 'L1' }, { payment: 6, line: 'L2' }, { payment: 99, line: 'L1' }],
      points: ['Paid twice on 2 Sep.', '', 7],
    }), lines, 7);
    expect(r.lines).toEqual(['sales', 'salary', null, undefined, undefined, undefined, undefined]);
    expect(r.points).toEqual(['Paid twice on 2 Sep.', '7']);
  });

  it('explains an answer that cannot be used', () => {
    expect(() => readMatches({ ...answer({}), stopReason: 'max_tokens' }, lines, 1)).toThrow(/too many payments/);
    expect(() => readMatches({ ...answer({}), text: 'no' }, lines, 1)).toThrow(/could not be read/);
  });
});
