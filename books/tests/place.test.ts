import { describe, expect, it } from 'vitest';
import type { ManagementPack, TableDataset } from '../src/domain/datasets';
import { gridFromCsv, guessLayout, readTable } from '../src/import/any';
import { addAnswer, finish, markUnseen, newReading, numbersIn } from '../src/import/answer';
import { importManagementPack } from '../src/import/management-pack';
import { readXlsx } from '../src/import/xlsx';
import { historicalChecks } from '../src/reporting/checks';
import { balanceSheet, cashFlow, incomeStatement } from '../src/reporting/historical';
import { cashPace, revenueRunRate, runway, summarise, ytdAmounts } from '../src/reporting/management';
import { buildMetrics, lastFiledCash } from '../src/reporting/metrics';
import { amountOf, applyPlaces, cell, checkSums, fileOf, makeTable, packFor, placeOf, setAbout, typed, whole, type PlaceTable } from '../src/reporting/place';
import { aboutOf, periodOf, whatOf } from '../src/reporting/recognise';
import { samplePackWorkbook } from './fixtures/sample-pack';

/** Every company and figure here is invented. */
function table(csv: string, name = 'Report', extra: Partial<TableDataset> = {}): TableDataset {
  const grid = gridFromCsv(csv.trim(), name);
  const g = guessLayout([grid], { headerRow: 0 });
  const { periods, lines } = readTable(grid, 0, 0, grid.rows[0]!.map((_, i) => i).slice(1));
  expect(g.sheet).toBe(0);
  return { kind: 'table', id: `d-${name}`, name, currency: 'SGD', sources: [`${name}.csv`], importedAt: '', periods, lines, ...extra };
}
const none = { set: null, pack: null };
const at = (t: PlaceTable, label: string, period: number) => amountOf(t, t.lines.find((l) => l.label === label)!, t.periods[period]!.key)?.toString();
const what = (t: PlaceTable) => Object.fromEntries(t.lines.map((l) => [l.label, l.what]));

const YEARS = `
Line,FY2024,FY2025
Revenue,410000,655000
Cost of sales,(180000),(262000)
Gross profit,230000,393000
Staff costs,(210000),(300000)
Rent and utilities,(36000),(42000)
Audit fees,(9000),(12000)
Government grants,40000,25000
Depreciation,(15000),(19000)
Profit / (loss) before tax,0,45000
Income tax expense,0,(5000)
Net profit for the year,0,40000`;

describe('recognising a document from its wording', () => {
  it('tells what a heading covers', () => {
    const p = (s: string) => { const x = periodOf(s); return [x.end, x.months, x.plan]; };
    expect(p('FY2025')).toEqual(['2025-12-31', 12, false]);
    expect(p('2025')).toEqual(['2025-12-31', 12, false]);
    expect(p('FY24A')).toEqual(['2024-12-31', 12, false]);
    expect(p('FY2027E')).toEqual(['2027-12-31', 12, true]);
    expect(p('Budget 2027')).toEqual(['2027-12-31', 12, true]);
    expect(p('Q3 2026')).toEqual(['2026-09-30', 3, false]);
    expect(p('3Q26')).toEqual(['2026-09-30', 3, false]);
    expect(p('H1 2026')).toEqual(['2026-06-30', 6, false]);
    expect(p('9M 2026')).toEqual(['2026-09-30', 9, false]);
    expect(p('9M26')).toEqual(['2026-09-30', 9, false]);
    expect(p('Jan–Sep 2026')).toEqual(['2026-09-30', 9, false]);
    expect(p('YTD Sep 2026')).toEqual(['2026-09-30', 9, false]);
    expect(p('Nine months ended 30 September 2026')).toEqual(['2026-09-30', 9, false]);
    expect(p('Year ended 31 December 2025')).toEqual(['2025-12-31', 12, false]);
    expect(p('Oct 2026')).toEqual(['2026-10-31', 1, false]);
    expect(p('2026-10')).toEqual(['2026-10-31', 1, false]);
    expect(p('31 Dec 2025')).toEqual(['2025-12-31', null, false]);
    expect(p('31.12.2025')).toEqual(['2025-12-31', null, false]);
    expect(periodOf('2025', '03-31').end).toBe('2025-03-31');
    expect(p('Notes')).toEqual([null, null, false]);
  });

  it('tells the statements apart', () => {
    expect(aboutOf('Report', ['Revenue', 'Cost of sales', 'Gross profit', 'Salaries'])).toBe('income');
    expect(aboutOf('Report', ['Trade receivables', 'Cash at bank', 'Total assets', 'Trade payables', 'Share capital'])).toBe('balance');
    expect(aboutOf('Report', ['Net cash from operating activities', 'Purchase of equipment', 'Net cash used in investing activities'])).toBe('cashflow');
    expect(aboutOf('Highlights', ['MRR', 'Paying customers', 'Runway'])).toBe('metrics');
    expect(aboutOf('Shopping', ['Apples', 'Pears'])).toBe('other');
  });

  it('knows a total from a line', () => {
    const w = (l: string, a: 'income' | 'balance' = 'income', under = '') => whatOf(l, a, under).what;
    for (const l of ['Gross profit', 'Total operating expenses', 'EBITDA', 'Loss before income tax', 'Profit for the year', 'Net loss', 'Operating loss', 'Total revenue', '(Loss)/profit before tax']) expect([l, w(l)]).toEqual([l, 'total']);
    for (const [l, k] of [['Sales of devices', 'revenue'], ['Net revenue', 'revenue'], ['Income tax expense', 'tax'], ['Interest income', 'interest-income'], ['Interest on borrowings', 'finance-cost'], ['CPF contributions', 'staff'], ['Foreign exchange loss', 'fx'], ['Other operating income', 'other-income'], ['Enterprise grant', 'grant'], ['Cost of goods sold', 'cost-of-sales'], ['Travel and entertainment', 'marketing'], ['Insurance', 'other-cost']]) expect([l, w(l!)]).toEqual([l, k]);
    expect(w('Other', 'balance', 'Non-current liabilities')).toBe('long-liability');
    expect(w('Bank overdraft', 'balance')).toBe('current-liability');
    expect(w('Cash and cash equivalents', 'balance', 'Current assets')).toBe('cash');
    expect(w('Plant and equipment', 'balance', 'Non-current assets')).toBe('fixed-asset');
    expect(w('Accumulated losses', 'balance', 'Equity')).toBe('equity');
  });
});

describe('yearly statements', () => {
  it('rebuilds the income statement and finds that it adds up', () => {
    const t = makeTable(table(YEARS, 'Income statement'));
    expect(what(t)).toMatchObject({ Revenue: 'revenue', 'Gross profit': 'total', 'Government grants': 'grant', 'Income tax expense': 'tax' });
    expect(checkSums(t)).toEqual([expect.objectContaining({ ok: true }), expect.objectContaining({ ok: true })]);
    expect(t.periods.map((p) => placeOf(t, p.key, none).to)).toEqual(['statements', 'statements']);
    const { set, pack, did } = applyPlaces([t], none, packFor([t], 'Acme'), 'Acme');
    expect(pack).toBeNull();
    expect(did).toEqual(['Income statement: FY2024 and FY2025']);
    const is = incomeStatement(set!);
    const y = set!.periods[1]!.id;
    const v = (id: string) => is.find((r) => r.id === id)!.values[y]!.toString();
    expect([v('revenue'), v('gross-profit'), v('profit-loss-before-tax'), v('net-income-loss')]).toEqual(['655000.00', '393000.00', '45000.00', '40000.00']);
    expect(historicalChecks(set!).filter((c) => c.level === 'error')).toEqual([]);
  });

  it('turns costs printed as positive numbers around', () => {
    const t = makeTable(table(YEARS.replace(/\((\d+)\)/g, '$1'), 'Income statement'));
    expect(at(t, 'Staff costs', 1)).toBe('-300000.00');
    expect(checkSums(t).every((c) => c.ok)).toBe(true);
    typed(t, t.lines.find((l) => l.label === 'Staff costs')!, t.periods[1]!.key, '-299000');
    expect(at(t, 'Staff costs', 1)).toBe('-299000.00');
    expect(t.cells[cell('staff-costs', 'p1')]).toBe('299000');
    expect(checkSums(t).map((c) => c.ok)).toEqual([true, false]);
  });

  it('keeps every decimal of amounts in millions', () => {
    const ds = table('Line,FY2025\nRevenue,1.23\nStaff costs,-0.98', 'P&L');
    const t = makeTable(ds, { times: 1_000_000, cells: { 'revenue|p0': '1.2345', 'staff-costs|p0': '-0.9876' } });
    expect([at(t, 'Revenue', 0), at(t, 'Staff costs', 0)]).toEqual(['1234500.00', '-987600.00']);
    expect(fileOf(t, none, [t]).lines[0]!.values.p0).toBe('1234500.00');
  });

  it('never replaces a year that is already there unless asked', () => {
    const first = applyPlaces([makeTable(table(YEARS, 'Income statement'))], none, null, 'Acme').set!;
    const again = makeTable(table(YEARS.replace('655000', '700000'), 'Income statement'));
    const books = { set: first, pack: null };
    expect(placeOf(again, 'p1', books).to).toBe('');
    expect(placeOf(again, 'p1', books).why).toContain('already in your statements');
    expect(applyPlaces([again], books, null, 'Acme').did).toEqual([]);
    again.chosen.p1 = 'statements';
    const { set } = applyPlaces([again], books, null, 'Acme');
    expect(set!.detail.find((d) => d.label === 'Revenue')!.values).toEqual({ [set!.periods[0]!.id]: '410000.00', [set!.periods[1]!.id]: '700000.00' });
    expect(first.detail.find((d) => d.label === 'Revenue')!.values[first.periods[1]!.id]).toBe('655000.00');
  });

  it('reads a balance sheet and a cash flow into the same year', () => {
    const bs = makeTable(table(`
Line,31 Dec 2025
Current assets,
Cash and bank balances,150000
Trade receivables,80000
Total current assets,230000
Non-current assets,
Plant and equipment,70000
Total assets,300000
Current liabilities,
Trade payables,60000
Non-current liabilities,
Shareholder loan,100000
Total liabilities,160000
Equity,
Share capital,200000
Accumulated losses,(60000)
Total equity,140000`, 'Balance sheet'));
    const cf = makeTable(table(`
Line,FY2025
Operating activities,
Profit before tax,45000
Change in working capital,(25000)
Net cash from operating activities,20000
Investing activities,
Purchase of equipment,(30000)
Financing activities,
Proceeds from shareholder loan,100000
Net increase in cash,90000
Cash at beginning of year,60000
Cash at end of year,150000`, 'Cash flow statement'));
    expect(what(bs)).toMatchObject({ 'Cash and bank balances': 'cash', 'Shareholder loan': 'long-liability', 'Accumulated losses': 'equity' });
    expect(what(cf)).toMatchObject({ 'Profit before tax': 'operating', 'Purchase of equipment': 'investing', 'Proceeds from shareholder loan': 'financing', 'Net cash from operating activities': 'total' });
    expect([...checkSums(bs), ...checkSums(cf)].map((c) => c.ok)).toEqual([true, true, true]);
    const { set, did } = applyPlaces([makeTable(table(YEARS, 'Income statement')), bs, cf], none, null, 'Acme');
    expect(did).toEqual(['Income statement: FY2024 and FY2025', 'Balance sheet: FY2025', 'Cash flow statement: FY2025']);
    expect(set!.periods.map((p) => p.label)).toEqual(['FY2024', 'FY2025']);
    const y = set!.periods[1]!.id;
    expect(balanceSheet(set!).gap[y]!.isZero()).toBe(true);
    expect(cashFlow(set!).closingDerived[y]!.toString()).toBe('150000.00');
    expect(historicalChecks(set!).filter((c) => c.level === 'error')).toEqual([]);
  });

  it('is not misled by note numbers, nor by a cost that sounds like income', () => {
    const t = makeTable(table(`
Line,Note,FY2025
Subscription revenue,4,500
Member subscriptions,,-20
Software subscriptions,5,-30
Payroll,6,-300
Net profit,,150`, 'P&L'));
    expect(what(t)).toMatchObject({ 'Subscription revenue': 'revenue', 'Member subscriptions': 'other-cost', 'Software subscriptions': 'other-cost' });
    expect(checkSums(t)).toHaveLength(1);
    expect(checkSums(t)[0]!.ok).toBe(true);
    expect(placeOf(t, t.periods[0]!.key, none).to).toBe('');
  });

  it('does not make a profit out of a lone revenue line', () => {
    const t = makeTable(table('Line,FY2024,FY2025\nRevenue,410000,655000', 'P&L', { about: 'income' }));
    expect(whole(t)).toBe(false);
    expect(placeOf(t, 'p1', none)).toMatchObject({ to: '', why: expect.stringContaining('Only a part') });
  });

  it('works out what a summary leaves between its totals', () => {
    const t = makeTable(table('Line,FY2025\nTotal revenue,655\nGross profit,393\nEBITDA,64', 'Summary'), { times: 1000 });
    expect(t.lines.filter((l) => l.derived).map((l) => [l.label, amountOf(t, l, 'p0')!.toString()])).toEqual([['Cost of sales', '-262000.00'], ['Running costs', '-329000.00']]);
    expect(checkSums(t).map((c) => c.ok)).toEqual([true]);
  });
});

describe('this year', () => {
  const NINE = `
Line,9M 2026
Device sales,500000
Cost of sales,(200000)
Salaries,(390000)
Office rent,(45000)
Loss before tax,(135000)`;

  it('starts a tracker when there is none, with burn and runway', () => {
    const t = makeTable(table(NINE, 'P&L'));
    const m = makeTable(table('Line,30 Sep 2026\nCash at bank,450000\nHeadcount,12\nPaying customers,85', 'Key figures', { about: 'metrics' }));
    const planned = packFor([t, m], 'Acme');
    expect(planned).toMatchObject({ fiscalYear: 2026, ytdMonths: 9, months: [{ month: '2026-10' }, { month: '2026-11' }, { month: '2026-12' }] });
    const { pack, set, did } = applyPlaces([t, m], none, planned, 'Acme');
    expect(set).toBeNull();
    expect(did).toEqual(['Year to date (Jan–Sep 2026): income and costs, cash and key figures']);
    const s = summarise(pack!, ytdAmounts(pack!));
    expect([s.commercialRevenue, s.grossProfit, s.result].map(String)).toEqual(['500000.00', '300000.00', '-135000.00']);
    expect(runway(pack!).months!.toNumber()).toBe(30);
    expect(pack!.kpis.map((k) => [k.label, k.ytdActual])).toEqual([['Headcount', '12'], ['Paying customers', '85']]);
  });

  it('adds nine months up, and leaves a gap alone', () => {
    const months = ['Jan', 'Feb', 'Mar'].map((x) => `${x} 2026`);
    const t = makeTable(table(`Line,${months.join(',')}\nSales,10,20,30\nSalaries,-5,-5,-5`, 'P&L'));
    const planned = packFor([t], 'Acme')!;
    expect([planned.fiscalYear, planned.ytdMonths]).toEqual([2026, 3]);
    const { pack } = applyPlaces([t], none, planned, 'Acme');
    expect(pack!.lines.map((l) => l.ytd)).toEqual(['60.00', '-15.00']);
    const gap = makeTable(table('Line,Oct 2026,Dec 2026\nSales,10,30\nSalaries,-5,-5', 'P&L'));
    const p2 = packFor([gap], 'Acme')!;
    expect([p2.ytdMonths, p2.months.map((x) => x.month)]).toEqual([9, ['2026-10', '2026-11', '2026-12']]);
    expect(gap.periods.map((p) => placeOf(gap, p.key, { set: null, pack: p2 }).to)).toEqual(['month:2026-10', 'month:2026-12']);
  });

  const sample = (): ManagementPack => importManagementPack(readXlsx(samplePackWorkbook()), 'sample.xlsx');

  it('fills an open month of the tracker line by line, and asks before replacing', () => {
    const pack = sample();
    const sales = pack.lines.find((l) => l.label === 'Sales')!;
    pack.months.find((m) => m.month === '2026-09')!.values[sales.id] = '999.00';
    const t = makeTable(table('Line,Sep 2026\nSales,12000\nSalary,(9000)\nParking,(120)', 'P&L Sep'));
    const books = { set: null, pack };
    expect(placeOf(t, 'p0', books).to).toBe('month:2026-09');
    const one = applyPlaces([t], books, null, 'x').pack!;
    const sep = (p: ManagementPack) => p.months.find((m) => m.month === '2026-09')!;
    expect(sep(one).values[sales.id]).toBe('999.00');
    expect(sep(one).values[pack.lines.find((l) => l.label === 'Salary')!.id]).toBe('-9000.00');
    expect(one.lines.find((l) => l.label === 'Parking')).toMatchObject({ kind: 'cost', ytd: '0.00' });
    t.replace.add(cell('sales', 'p0'));
    expect(sep(applyPlaces([t], books, null, 'x').pack!).values[sales.id]).toBe('12000.00');
    expect(sep(pack).values[sales.id]).toBe('999.00');
  });

  it('takes the cash of a month from a balance sheet, and nothing else of it', () => {
    const t = makeTable(table('Line,30 Sep 2026\nCash at bank,88000\nTrade receivables,5000\nTrade payables,3000\nShare capital,90000', 'Balance sheet'));
    const { pack, set, did } = applyPlaces([t], { set: null, pack: sample() }, null, 'x');
    expect(set).toBeNull();
    expect(did).toEqual(['Monthly tracker, Sep 2026: cash']);
    expect(pack!.months.find((m) => m.month === '2026-09')!.cash).toBe('88000.00');
  });

  it('keeps a plan away from actual figures', () => {
    const t = makeTable(table('Line,Budget 2027\nSales,900\nSalaries,-700', 'Budget'));
    expect(placeOf(t, 'p0', { set: null, pack: sample() })).toMatchObject({ to: '', why: expect.stringContaining('plan') });
  });

  it('waits for a rate when the document is in another currency', () => {
    const t = makeTable(table(YEARS, 'Income statement', { currency: 'USD' }));
    expect(placeOf(t, 'p1', none)).toMatchObject({ to: '', why: expect.stringContaining('exchange rate') });
    t.rate = '1.3';
    expect(placeOf(t, 'p1', none).to).toBe('statements');
    expect(at(t, 'Revenue', 1)).toBe('851500.00');
    expect(checkSums(t).every((c) => c.ok)).toBe(true);
  });

  it('starts again from the wording when the person says it is another statement', () => {
    const t = makeTable(table('Line,FY2025\nTrade receivables,10\nShare capital,10', 'x', { about: 'income' }));
    setAbout(t, 'balance');
    expect(what(t)).toEqual({ 'Trade receivables': 'current-asset', 'Share capital': 'equity' });
    expect(checkSums(t).map((c) => c.ok)).toEqual([true]);
  });
});

describe('run rates', () => {
  const nine = () => makeTable(table('Line,9M 2026\nSales,720000\nCost of sales,-270000\nSalaries,-540000', 'P&L'));
  const cash = (day: string, v: number) => makeTable(table(`Line,${day}\nCash at bank,${v}`, `Cash ${day}`, { about: 'metrics' }));
  it('takes a year of revenue at the present pace', () => {
    const tables = [nine(), cash('30 Sep 2026', 410000)];
    const { pack } = applyPlaces(tables, none, packFor(tables, 'Acme'), 'Acme');
    expect(revenueRunRate(pack!)).toMatchObject({ basis: 'average month of Jan–Sep 2026' });
    expect(revenueRunRate(pack!)!.perYear.toString()).toBe('960000.00');
    expect(cashPace(pack!)).toBeNull(); // one balance says nothing about speed
    const oct = makeTable(table('Line,Oct 2026\nSales,88000\nSalaries,-60000', 'P&L Oct'));
    const later = applyPlaces([oct, cash('31 Oct 2026', 380000)], { set: null, pack }, null, 'Acme').pack!;
    expect(revenueRunRate(later)!.perYear.toString()).toBe('1056000.00');
    const pace = cashPace(later)!;
    expect([pace.perMonth.toString(), pace.months!.toDecimalPlaces(1).toString(), pace.basis]).toEqual(['-30000.00', '12.7', 'from Sep 2026 to Oct 2026']);
  });
  it('starts from the last filed year when there is one, and can be searched', () => {
    const bs = makeTable(table('Line,31 Dec 2025\nCash at bank,500000\nShare capital,500000', 'Balance sheet'));
    const tables = [bs, nine(), cash('30 Sep 2026', 410000)];
    const { set, pack } = applyPlaces(tables, none, packFor(tables, 'Acme'), 'Acme');
    expect(lastFiledCash(set)).toEqual({ year: 2025, month: 12, cash: '500000.00' });
    expect(cashPace(pack!, lastFiledCash(set))!.perMonth.toString()).toBe('-10000.00');
    const m = buildMetrics(set, pack);
    expect(m.filter((x) => x.id.endsWith('run-rate')).map((x) => [x.id, x.points[0]!.value.toString()])).toEqual([['run-rate', '960000'], ['cash-run-rate', '-10000']]);
  });
  it('uses the months when the year to date is empty', () => {
    const t = makeTable(table('Line,Oct 2026,Nov 2026\nSales,10000,14000\nSalaries,-20000,-20000', 'P&L'));
    const { pack } = applyPlaces([t], none, packFor([t], 'Acme'), 'Acme');
    expect(runway(pack!).burnPerMonth!.toString()).toBe('8000.00');
    expect(revenueRunRate(pack!)).toMatchObject({ basis: 'average of Oct 2026 to Nov 2026' });
  });
});

describe('what an AI answers about a statement', () => {
  const answer = `{"kind":"table","title":"Income statement","currency":"SGD","about":"income","company":"Acme Pte Ltd","times":1000,"columns":["Line","What","FY2024","FY2025"],"periods":[{"end":"2024-12-31","months":12,"plan":false},{"end":"2025-12-31","months":12,"plan":false}]}
["Sales","revenue","410.5","655"]
["Staff","staff","(300)","(480)"]
["Total expenses","other-cost","(300)","(480)"]
["Profit before tax","total","110.5","175"]
{"notes":""}`;
  it('comes with what each line and period is', () => {
    const r = newReading();
    addAnswer(r, answer);
    const read = finish(r)[0]!;
    expect(read.grid.rows[0]).toEqual(['Line', 'FY2024', 'FY2025']);
    expect(read.figures).toMatchObject({ about: 'income', company: 'Acme Pte Ltd', times: 1000, what: ['revenue', 'staff', 'other-cost', 'total'], periods: [{ end: '2024-12-31', months: 12, plan: false }, { end: '2025-12-31' }] });
    markUnseen(read, 'Sales 410.5 655.0 Staff (300) (480) Profit before tax 110.5 157');
    expect(read.figures!.unseen).toEqual(['3|1']);
  });
  it('is not believed when it calls a total a cost', () => {
    const t = makeTable(table('Line,FY2025\nSales,655\nStaff,-480\nTotal expenses,-480\nProfit before tax,175'), {});
    const ds = { ...t.ds, about: 'income' as const, lines: t.ds.lines.map((l, i) => ({ ...l, what: (['revenue', 'staff', 'other-cost', 'total'] as const)[i] })) };
    const u = makeTable(ds);
    expect(what(u)['Total expenses']).toBe('total');
    expect(checkSums(u).map((c) => c.ok)).toEqual([true]);
  });
  it('finds amounts written short', () => {
    const n = numbersIn('Cash S$1.2m, burn 80k a month, ARR of S$ 1,450,000 and 12.5% churn');
    for (const x of [1200000, 80000, 1450000, 12.5]) expect(n.has(x), String(x)).toBe(true);
  });
  it('is understood in the shapes a small model likes better', () => {
    const heading = JSON.parse(answer.split('\n')[0]!) as Record<string, unknown>;
    const rows = answer.split('\n').slice(1, 5).map((l) => JSON.parse(l) as string[]);
    const shapes = [
      `Here is the table:\n\`\`\`json\n${JSON.stringify({ tables: [{ ...heading, rows, notes: 'Page 2 is blurred.' }] }, null, 2)}\n\`\`\``,
      [JSON.stringify(heading), ...rows.map((r) => JSON.stringify({ Line: r[0], What: r[1]!.replace('-', '_'), FY2024: r[2], FY2025: Number(r[3]!.replace(/[()]/g, '')) || r[3] }))].join('\n'),
      [JSON.stringify({ ...heading, columns: ['Line', 'FY2024', 'FY2025'], times: '1000' }), ...rows.map((r) => JSON.stringify(r))].join('\n'),
    ];
    for (const s of shapes) {
      const r = newReading();
      addAnswer(r, s);
      const read = finish(r)[0]!;
      expect(read.grid.rows).toHaveLength(5);
      expect(read.grid.rows[1]!.slice(0, 3)).toEqual(['Sales', '410.5', '655']);
      expect(read.figures!.times).toBe(1000);
      expect([null, 'staff']).toContain(read.figures!.what[1]);
    }
  });
  it('goes on with the same statement over two answers', () => {
    const r = newReading();
    addAnswer(r, answer.split('\n').slice(0, 3).join('\n'));
    addAnswer(r, [answer.split('\n')[0], ...answer.split('\n').slice(3)].join('\n'));
    const read = finish(r);
    expect(read).toHaveLength(1);
    expect(read[0]!.figures!.what).toHaveLength(4);
  });
});
