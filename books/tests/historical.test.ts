import { describe, expect, it } from 'vitest';
import type { HistoricalSet } from '../src/domain/datasets';
import { Money } from '../src/domain/money';
import { fmtK } from '../src/reporting/format';
import { importFinancialStatements, looksLikeFinancialStatements } from '../src/import/financial-statements';
import { readXlsx } from '../src/import/xlsx';
import { historicalChecks } from '../src/reporting/checks';
import { balanceSheet, cashFlow, incomeStatement } from '../src/reporting/historical';
import { sampleStatementsWorkbook } from './fixtures/sample-statements';

const load = () => importFinancialStatements(readXlsx(sampleStatementsWorkbook()), 'sample.xlsx');

describe('financial statements import', () => {
  it('reads periods, detail lines, balance sheet sections and flags', () => {
    expect(looksLikeFinancialStatements(readXlsx(sampleStatementsWorkbook()))).toBe(true);
    const set = load();
    expect(set.company).toBe('Imaginary Pte. Ltd.');
    expect(set.periods.map((p) => [p.id, p.endDate, p.months])).toEqual([['fy24a-reported', '2024-12-31', 12], ['fy25a-reported', '2025-12-31', 12]]);
    expect(set.detail).toHaveLength(5);
    expect(set.balanceSheet.lines.find((l) => l.id.startsWith('plant'))).toMatchObject({ role: 'asset', group: 'non-current', flag: 'F1' });
    expect(set.flags[0]).toMatchObject({ code: 'F1', amount: '500.00' });
  });
});

describe('rebuilt statements', () => {
  it('rebuilds the income statement from the detail', () => {
    const is = incomeStatement(load());
    const get = (id: string) => is.find((r) => r.id === id)!.values['fy25a-reported']!.toString();
    expect(get('gross-profit')).toBe('3000.00');
    expect(get('core-ebitda-excl-grants')).toBe('-3500.00');
    expect(get('profit-loss-before-tax')).toBe('-2500.00');
  });

  it('checks the balance sheet balances', () => {
    const bs = balanceSheet(load());
    expect(Object.values(bs.gap).every((g) => g.isZero())).toBe(true);
  });

  it('rebuilds the cash flow and finds the S$500 gap to the balance sheet', () => {
    const cf = cashFlow(load());
    expect(cf.closingDerived['fy25a-reported']!.toString()).toBe('500.00');
    expect(cf.closingPerBalanceSheet['fy25a-reported']!.toString()).toBe('1000.00');
  });
});

describe('historical checks', () => {
  it('finds what an investor would question', () => {
    const titles = historicalChecks(load()).map((c) => `${c.level}: ${c.title}`);
    expect(titles).toContain('ok: FY25A (Reported): detailed P&L adds up to the filed result');
    expect(titles).toContain('error: FY25A (Reported): cash flow is S$500 away from the balance-sheet cash');
    expect(titles.some((t) => /info: FY25A \(Reported\): S\$500 of the change in "Accumulated losses"/.test(t))).toBe(true);
    expect(titles).toContain('info: Trade receivables stayed at S$300 from FY24A to FY25A');
  });
});

describe('exchange rates and small amounts', () => {
  it('adds the effect of exchange rates on cash after the net change, outside operating cash flow', () => {
    const p = { id: 'a', label: 'FY1', basis: 'Reported', months: 12, endDate: '2025-12-31' };
    const v = (x: string) => ({ a: x });
    const set: HistoricalSet = {
      kind: 'historical', sourceName: '', importedAt: '', company: '', currency: 'SGD', periods: [p], detail: [], filedPbt: {}, incomeStatementStated: {}, flags: [], warnings: [],
      balanceSheet: { lines: [{ id: 'cash', label: 'Cash and cash equivalents', role: 'asset', group: 'current', values: v('70.00') }], stated: {} },
      cashFlow: { lines: [{ id: 'l', label: 'Loss', section: 'operating', values: v('-50.00') }, { id: 'x', label: 'Effect of exchange rates on cash', section: 'exchange', values: v('20.00') }], stated: { 'opening-cash': v('100.00') } },
    };
    const cf = cashFlow(set);
    expect(cf.rows.find((r) => r.id === 'cfo')!.values.a!.toString()).toBe('-50.00');
    expect(cf.rows.find((r) => r.id === 'net-change')!.values.a!.toString()).toBe('-50.00');
    expect(cf.closingDerived.a!.toString()).toBe('70.00');
    expect(cf.rows.map((r) => r.id).indexOf('x')).toBeGreaterThan(cf.rows.map((r) => r.id).indexOf('opening-cash'));
  });
  it('never hides a small amount behind "S$0.0k"', () => {
    expect([fmtK(Money.of('5')), fmtK(Money.of('-490')), fmtK(Money.of('999.4')), fmtK(Money.of('1000')), fmtK(Money.zero())]).toEqual(['S$5', '(S$490)', 'S$999.40', 'S$1.0k', 'S$0.0k']);
  });
});
