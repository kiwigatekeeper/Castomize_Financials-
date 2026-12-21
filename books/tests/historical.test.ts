import { describe, expect, it } from 'vitest';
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
