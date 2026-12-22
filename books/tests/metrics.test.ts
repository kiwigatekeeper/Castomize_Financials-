import { describe, expect, it } from 'vitest';
import { importFinancialStatements } from '../src/import/financial-statements';
import { importManagementPack } from '../src/import/management-pack';
import { readXlsx } from '../src/import/xlsx';
import { buildMetrics, latestPoint, searchMetrics } from '../src/reporting/metrics';
import { samplePackWorkbook } from './fixtures/sample-pack';
import { sampleStatementsWorkbook } from './fixtures/sample-statements';

const pack = () => importManagementPack(readXlsx(samplePackWorkbook()), 'sample.xlsx');
const set = () => importFinancialStatements(readXlsx(sampleStatementsWorkbook()), 'sample.xlsx');

describe('figures for the search bar', () => {
  it('follows revenue from the filed accounts to this year and the projection', () => {
    const revenue = buildMetrics(set(), pack()).find((m) => m.id === 'revenue')!;
    const bases = revenue.points.map((p) => p.basis);
    expect(bases[0]).toBe('Filed accounts');
    expect(bases).toContain('Actual');
    expect(bases.at(-1)).toBe('Projection');
    // This year's revenue is the commercial lines only (grants are a figure of their own).
    const ytd = revenue.points.find((p) => p.page === 'Year to date')!;
    expect(ytd.value.toString()).toBe('60000.1');
    expect(ytd.months).toBe(6);
  });

  it('finds figures by name or by everyday words, best match first', () => {
    const all = buildMetrics(set(), pack());
    expect(searchMetrics(all, 'revenue')[0]!.id).toBe('revenue');
    expect(searchMetrics(all, 'turnover')[0]!.id).toBe('revenue');
    expect(searchMetrics(all, 'bank')[0]!.id).toBe('cash');
    expect(searchMetrics(all, 'cash')[0]!.id).toBe('cash');
    expect(searchMetrics(all, 'sal').map((m) => m.name)).toContain('Salary');
    expect(searchMetrics(all, 'zzz')).toEqual([]);
    expect(searchMetrics(all, '   ')).toEqual([]);
  });

  it('works with only one of the two workbooks loaded', () => {
    expect(buildMetrics(null, pack()).some((m) => m.group === 'Balance sheet')).toBe(false);
    expect(buildMetrics(set(), null).find((m) => m.id === 'revenue')!.points.every((p) => p.basis === 'Filed accounts')).toBe(true);
    expect(buildMetrics(null, null)).toEqual([]);
  });

  it('shows the newest actual figure in previews, not the projection', () => {
    const profit = buildMetrics(set(), pack()).find((m) => m.id === 'profit')!;
    expect(latestPoint(profit)!.basis).not.toBe('Projection');
  });

  it('adds EBITDA for this year as commercial revenue minus every cost, and free cash flow from the cash flow statement', () => {
    const all = buildMetrics(set(), pack());
    const ebitda = all.find((m) => m.id === 'ebitda')!;
    const ytd = ebitda.points.find((p) => p.page === 'Year to date')!;
    // Sample pack: sales 60,000.10; costs -30,000 - 90,000 - 6,000. Grants are left out.
    expect(ytd.value.toString()).toBe('-65999.9');
    const fcf = all.find((m) => m.id === 'fcf')!;
    expect(fcf.points.map((p) => p.value.toString())).toEqual(['-800', '-2500']);
    expect(fcf.points.every((p) => p.basis === 'Filed accounts')).toBe(true);
    expect(searchMetrics(all, 'ebitda')[0]!.id).toBe('ebitda');
  });
});


describe('imported files as figures', () => {
  it('turns a bank statement into money in, out, net, balance and categories by month', async () => {
    const { buildMetrics: build, periodSortKey } = await import('../src/reporting/metrics');
    const ds = {
      kind: 'transactions' as const, id: 'bank', name: 'Bank', sources: ['b.csv'], importedAt: '2026-12-22T00:00:00Z',
      rows: [
        { date: '2026-10-02', description: 'Client', amount: '1000.00', balance: '1000.00', category: 'Sales' },
        { date: '2026-10-05', description: 'Rent', amount: '-400.00', balance: '600.00', category: 'Rent' },
        { date: '2026-11-03', description: 'Client', amount: '500.00', balance: '1100.00', category: 'Sales' },
      ],
    };
    const all = build(null, null, [ds]);
    const get = (id: string) => all.find((m) => m.id === id)!.points.map((p) => [p.period, p.value.toString()]);
    expect(get('ds-bank-in')).toEqual([['Oct 2026', '1000'], ['Nov 2026', '500']]);
    expect(get('ds-bank-out')).toEqual([['Oct 2026', '-400'], ['Nov 2026', '0']]);
    expect(get('ds-bank-balance')).toEqual([['End of Oct 2026', '600'], ['End of Nov 2026', '1100']]);
    expect(get('ds-bank-cat-sales')).toEqual([['Oct 2026', '1000'], ['Nov 2026', '500']]);
    const order = ['Q4 2026 target', 'Oct 2026 (open)', 'FY25A', 'Jan–Sep 2026', 'Q4 2026', 'End of FY24A', 'Today'];
    expect([...order].sort((a, b) => periodSortKey(a) - periodSortKey(b))).toEqual(['End of FY24A', 'FY25A', 'Jan–Sep 2026', 'Oct 2026 (open)', 'Q4 2026', 'Q4 2026 target', 'Today']);
  });
});
