import { describe, expect, it } from 'vitest';
import { importManagementPack, looksLikeManagementPack } from '../src/import/management-pack';
import { readXlsx } from '../src/import/xlsx';
import { packChecks } from '../src/reporting/checks';
import { latestKpi, outlook, pipelineSummary, projectedAmount, runway, summarise, tracker, ytdAmounts } from '../src/reporting/management';
import { samplePackWorkbook } from './fixtures/sample-pack';

const load = () => importManagementPack(readXlsx(samplePackWorkbook()), 'sample.xlsx');

describe('management pack import', () => {
  it('recognises the workbook and reads lines, classifications and rules', () => {
    const wb = readXlsx(samplePackWorkbook());
    expect(looksLikeManagementPack(wb)).toBe(true);
    const pack = load();
    expect(pack.company).toBe('Acme Casts');
    expect(pack.ytdMonths).toBe(6);
    expect(pack.lines.map((l) => [l.id, l.ytd])).toEqual([
      ['sales', '60000.10'], ['grant-revenue', '30000.00'],
      ['cost-of-goods-sold', '-30000.00'], ['salary', '-90000.00'], ['legal-expenses', '-6000.00'],
    ]);
    const cogs = pack.lines.find((l) => l.id === 'cost-of-goods-sold')!;
    expect(cogs.projection).toEqual({ mode: 'percentOf', baseLineId: 'sales', rate: '0.5' });
    expect(pack.lines.find((l) => l.id === 'legal-expenses')!.oneOff).toBe(true);
    expect(pack.months.map((m) => [m.month, m.status])).toEqual([['2026-07', 'Closed'], ['2026-08', 'Open'], ['2026-09', 'Open']]);
    expect(pack.pipeline.committedStages).toEqual(['Signed agreement', 'Purchase order']);
  });
});

describe('management calculations', () => {
  it('summarises YTD: gross margin on commercial revenue, one-offs added back', () => {
    const pack = load();
    const s = summarise(pack, ytdAmounts(pack));
    expect(s.commercialRevenue.toString()).toBe('60000.10');
    expect(s.grossProfit.toString()).toBe('30000.10');
    expect(s.result.toString()).toBe('-35999.90');
    expect(s.oneOffCosts.toString()).toBe('6000.00');
    expect(s.resultExclOneOffs.toString()).toBe('-29999.90');
    expect(s.underlying.toString()).toBe('-59999.90');
  });

  it('follows percentage rules, so changing sales changes COGS', () => {
    const pack = load();
    const cogs = pack.lines.find((l) => l.id === 'cost-of-goods-sold')!;
    expect(projectedAmount(cogs, pack).toString()).toBe('-20000.00');
    pack.lines.find((l) => l.id === 'sales')!.projection = { mode: 'fixed', amount: '50000.00' };
    expect(projectedAmount(cogs, pack).toString()).toBe('-25000.00');
  });

  it('stops a rule that depends on itself', () => {
    const pack = load();
    const sales = pack.lines.find((l) => l.id === 'sales')!;
    sales.projection = { mode: 'percentOf', baseLineId: 'grant-revenue', rate: '1' };
    pack.lines.find((l) => l.id === 'grant-revenue')!.projection = { mode: 'percentOf', baseLineId: 'sales', rate: '1' };
    expect(() => outlook(pack)).toThrow(/depends on itself/);
  });

  it('works out runway from the latest closed month and says so', () => {
    const r = runway(load());
    expect(r.burnPerMonth!.toString()).toBe('5999.98'); // 35,999.90 ÷ 6 = 5,999.983…, rounded to the cent
    expect(r.cash!.toString()).toBe('80000.00'); // July is the only closed month
    expect(r.cashSource).toMatch(/Jul 2026/);
  });

  it('tracks the quarter against the projection', () => {
    const t = tracker(load());
    expect(t.closedCount).toBe(1);
    expect(t.revenue.actual.toString()).toBe('32000.00');
    expect(t.revenue.projection.toString()).toBe('50000.00');
  });

  it('adds up flow KPIs and takes the latest value of stock KPIs', () => {
    const pack = load();
    expect(latestKpi(pack, 'units-shipped-casts')).toEqual({ value: '45', from: 'months only (YTD figure missing)' });
    expect(latestKpi(pack, 'units-on-order-committed-pos').value).toBe('120');
  });

  it('counts only committed stages in signed & ordered', () => {
    const p = pipelineSummary(load());
    expect(p.committed.value.toString()).toBe('50000.00');
    expect(p.total.deals).toBe(3);
  });
});

describe('management checks', () => {
  it('confirms the totals and flags the gaps an investor would spot', () => {
    const checks = packChecks(load());
    const titles = checks.map((c) => `${c.level}: ${c.title}`);
    expect(checks.filter((c) => c.level === 'error')).toEqual([]);
    expect(titles.filter((t) => t.startsWith('ok')).length).toBe(6);
    expect(titles).toContain('warn: "Units on order (committed POs)" has two different values');
    expect(titles).toContain('warn: "Units shipped (casts)" has no figure for Jan–Jun 2026');
    expect(titles.some((t) => t.startsWith('warn: No cash balance'))).toBe(true);
  });
});
