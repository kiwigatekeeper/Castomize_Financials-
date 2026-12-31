import type { Dataset, HistoricalSet, ManagementPack, PackLine } from '../domain/datasets';
import { Dec, Money } from '../domain/money';
import { slug } from '../import/grid';
import { byCategory, monthly, NO_CATEGORY } from './datasets';
import { balanceSheet, cashFlow, incomeStatement, mainPeriods, type Row } from './historical';
import {
  cashPace, latestKpi, monthLabel, nextQuarterLabel, outlook, pipelineSummary, revenueRunRate, runway, summarise, ytdAmounts, ytdLabel, type Summary,
} from './management';

/**
 * Every figure the app knows, gathered into "metrics" that can be searched and
 * looked at on their own. A metric is one figure over time: past years from the
 * statements, this year to date, each month, and the projection.
 */

export type Unit = 'money' | 'percent' | 'count' | 'months';
export type Basis = 'Filed accounts' | 'Actual' | 'Projection' | 'Target';

export interface MetricPoint {
  period: string;
  /** Length of the period in months, for figures that add up over time. */
  months: number | null;
  value: Dec;
  basis: Basis;
  /** The page it comes from. */
  page: string;
  href: string;
}

export interface Metric {
  id: string;
  name: string;
  group: string;
  unit: Unit;
  /** true: adds up over time (revenue, costs); false: a level at a date (cash, headcount) or a ratio. */
  flow: boolean;
  points: MetricPoint[];
  href: string;
  about: string;
  keywords: string[];
  /** Set for imported files in another currency than SGD. */
  currency?: string;
}

const dec = (v: string | null | undefined): Dec | null => (v == null ? null : new Dec(v));
const sumDec = (xs: (Dec | null)[]): Dec | null => {
  const present = xs.filter((x): x is Dec => x !== null);
  return present.length ? present.reduce((a, b) => a.plus(b), new Dec(0)) : null;
};

const STATEMENTS = '#/statements';
const YTD = '#/ytd';
const OUTLOOK = '#/outlook';
const MONTHLY = '#/monthly';

interface Ctx {
  set: HistoricalSet | null;
  pack: ManagementPack | null;
  ytd: Summary | null;
  proj: Summary | null;
}

// ---------- building blocks ----------

function statementPoints(ctx: Ctx, row: Row | undefined, flow: boolean): MetricPoint[] {
  if (!ctx.set || !row) return [];
  return mainPeriods(ctx.set).flatMap((p) => {
    const v = row.values[p.id];
    return v ? [{ period: p.label, months: flow ? p.months : null, value: v.amount, basis: 'Filed accounts' as Basis, page: 'Statements', href: STATEMENTS }] : [];
  });
}

function ytdPoint(ctx: Ctx, value: Money | Dec | null, flow: boolean): MetricPoint[] {
  if (!ctx.pack || value === null) return [];
  return [{ period: ytdLabel(ctx.pack), months: flow ? ctx.pack.ytdMonths : null, value: value instanceof Money ? value.amount : value, basis: 'Actual', page: 'Year to date', href: YTD }];
}

function projPoint(ctx: Ctx, value: Money | Dec | null, flow: boolean): MetricPoint[] {
  if (!ctx.pack || value === null) return [];
  return [{ period: nextQuarterLabel(ctx.pack), months: flow ? ctx.pack.monthsInQuarter : null, value: value instanceof Money ? value.amount : value, basis: 'Projection', page: 'Outlook', href: OUTLOOK }];
}

/** One point per month that has at least one figure for the lines picked. */
function monthPoints(ctx: Ctx, lines: PackLine[]): MetricPoint[] {
  if (!ctx.pack) return [];
  return ctx.pack.months.flatMap((m) => {
    const v = sumDec(lines.map((l) => dec(m.values[l.id])));
    return v ? [{ period: monthName(m), months: 1, value: v, basis: 'Actual' as Basis, page: 'Monthly', href: MONTHLY }] : [];
  });
}

const ratioDec = (a: Dec, b: Dec): Dec | null => (b.isZero() ? null : a.dividedBy(b));

/** Cash at the end of the last filed year, to measure how fast it has moved since. */
export function lastFiledCash(set: HistoricalSet | null): { year: number; month: number; cash: string } | null {
  const p = set && mainPeriods(set).filter((x) => x.endDate).at(-1);
  const v = p && set.balanceSheet.lines.find((l) => l.role === 'asset' && /cash/i.test(l.label))?.values[p.id];
  return p && v != null ? { year: Number(p.endDate!.slice(0, 4)), month: Number(p.endDate!.slice(5, 7)), cash: v } : null;
}

/** "Oct 2026 (open)" while the month is not closed yet, so a partial month is never mistaken for a full one. */
const monthName = (m: { month: string; status: 'Open' | 'Closed' }) => `${monthLabel(m.month)}${m.status === 'Open' ? ' (open)' : ''}`;

// ---------- the index ----------

export function buildMetrics(set: HistoricalSet | null, pack: ManagementPack | null, datasets: Dataset[] = []): Metric[] {
  const ctx: Ctx = { set, pack, ytd: pack ? summarise(pack, ytdAmounts(pack)) : null, proj: pack ? outlook(pack).projected : null };
  const metrics: Metric[] = [];
  const add = (m: Metric) => { if (m.points.length) metrics.push(m); };

  const is = set ? incomeStatement(set) : [];
  const isRow = (id: string) => is.find((r) => r.id === id);
  const bs = set ? balanceSheet(set).rows : [];
  const cashLine = set?.balanceSheet.lines.find((l) => l.role === 'asset' && /cash/i.test(l.label));
  const lines = pack?.lines ?? [];
  const commercial = lines.filter((l) => l.kind === 'revenue' && l.revenueType === 'Commercial');
  const grantLines = lines.filter((l) => l.kind === 'revenue' && l.revenueType === 'Grant');
  const directLines = lines.filter((l) => l.kind === 'cost' && l.costCategory === 'Direct Costs');
  const costLines = lines.filter((l) => l.kind === 'cost');
  const KEY = 'Key figures';

  // --- Key figures: the same figure followed from the filed accounts to the projection.
  add({
    id: 'revenue', name: 'Revenue', group: KEY, unit: 'money', flow: true, href: YTD,
    keywords: ['sales', 'turnover', 'commercial revenue', 'income', 'top line'],
    about: 'Money earned from customers for products and services, without grants. Past years are the Revenue line of the filed income statement; this year is the lines marked Commercial.',
    points: [...statementPoints(ctx, isRow('revenue'), true), ...ytdPoint(ctx, ctx.ytd?.commercialRevenue ?? null, true), ...monthPoints(ctx, commercial), ...projPoint(ctx, ctx.proj?.commercialRevenue ?? null, true)],
  });
  add({
    id: 'grants', name: 'Government grants', group: KEY, unit: 'money', flow: true, href: YTD,
    keywords: ['grant', 'subsidy', 'subsidies', 'government', 'grant revenue'],
    about: 'Grants received from public bodies. They are kept apart from revenue so they do not flatter sales.',
    points: [...statementPoints(ctx, isRow('government-grants'), true), ...ytdPoint(ctx, ctx.ytd?.grantRevenue ?? null, true), ...monthPoints(ctx, grantLines), ...projPoint(ctx, ctx.proj?.grantRevenue ?? null, true)],
  });
  add({
    id: 'total-revenue', name: 'Total revenue (incl. grants)', group: KEY, unit: 'money', flow: true, href: YTD,
    keywords: ['all revenue', 'total income', 'revenue and grants'],
    about: 'Every income line of this year added together: commercial revenue, grants and other income.',
    points: [...ytdPoint(ctx, ctx.ytd?.totalRevenue ?? null, true), ...monthPoints(ctx, lines.filter((l) => l.kind === 'revenue')), ...projPoint(ctx, ctx.proj?.totalRevenue ?? null, true)],
  });
  add({
    id: 'gross-profit', name: 'Gross profit', group: KEY, unit: 'money', flow: true, href: YTD,
    keywords: ['gross', 'contribution'],
    about: 'Revenue minus the direct cost of what was sold.',
    points: [
      ...statementPoints(ctx, isRow('gross-profit'), true),
      ...ytdPoint(ctx, ctx.ytd?.grossProfit ?? null, true),
      ...monthPoints(ctx, [...commercial, ...directLines]),
      ...projPoint(ctx, ctx.proj?.grossProfit ?? null, true),
    ],
  });
  const marginPoints: MetricPoint[] = [];
  if (set) {
    for (const p of mainPeriods(set)) {
      const r = isRow('revenue')?.values[p.id];
      const g = isRow('gross-profit')?.values[p.id];
      const m = r && g ? ratioDec(g.amount, r.amount) : null;
      if (m) marginPoints.push({ period: p.label, months: null, value: m, basis: 'Filed accounts', page: 'Statements', href: STATEMENTS });
    }
  }
  add({
    id: 'gross-margin', name: 'Gross margin', group: KEY, unit: 'percent', flow: false, href: YTD,
    keywords: ['margin', 'gross margin %', 'markup'],
    about: 'Gross profit as a share of commercial revenue. Grants are left out so they do not flatter it.',
    points: [...marginPoints, ...ytdPoint(ctx, ctx.ytd?.grossMargin ?? null, false), ...projPoint(ctx, ctx.proj?.grossMargin ?? null, false)],
  });
  add({
    id: 'profit', name: 'Profit / (loss) before tax', group: KEY, unit: 'money', flow: true, href: YTD,
    keywords: ['profit', 'loss', 'result', 'earnings', 'bottom line', 'net income', 'ebt', 'p&l'],
    about: 'Everything earned minus everything spent, before tax. A figure in brackets is a loss.',
    points: [...statementPoints(ctx, isRow('profit-loss-before-tax'), true), ...ytdPoint(ctx, ctx.ytd?.result ?? null, true), ...monthPoints(ctx, lines), ...projPoint(ctx, ctx.proj?.result ?? null, true)],
  });
  add({
    id: 'total-costs', name: 'Total costs', group: KEY, unit: 'money', flow: true, href: YTD,
    keywords: ['costs', 'expenses', 'spending', 'opex', 'spend'],
    about: 'Every cost line of this year added together, direct costs included. Costs are negative.',
    points: [...ytdPoint(ctx, ctx.ytd?.totalCosts ?? null, true), ...monthPoints(ctx, costLines), ...projPoint(ctx, ctx.proj?.totalCosts ?? null, true)],
  });

  // EBITDA. The statements have it; this year's management figures have no depreciation,
  // interest or tax lines, so this year it is commercial revenue (plus grants) minus every cost.
  const ebitdaThisYear = (s: Summary | null, withGrants: boolean) => (s ? s.commercialRevenue.plus(s.totalCosts).plus(withGrants ? s.grantRevenue : Money.zero()) : null);
  const NO_DA = 'This year’s management figures have no depreciation, interest or tax lines, so this year it is commercial revenue minus every cost';
  add({
    id: 'ebitda', name: 'EBITDA (excl. grants)', group: KEY, unit: 'money', flow: true, href: STATEMENTS,
    keywords: ['ebitda', 'core ebitda', 'operating profit', 'earnings'],
    about: `Earnings before interest, tax, depreciation and amortisation, without grants: what the business itself earns or loses. Past years are the Core EBITDA line of the statements. ${NO_DA}.`,
    points: [
      ...statementPoints(ctx, isRow('core-ebitda-excl-grants'), true),
      ...ytdPoint(ctx, ebitdaThisYear(ctx.ytd, false), true),
      ...monthPoints(ctx, [...commercial, ...costLines]),
      ...projPoint(ctx, ebitdaThisYear(ctx.proj, false), true),
    ],
  });
  add({
    id: 'ebitda-incl-grants', name: 'EBITDA (incl. grants)', group: KEY, unit: 'money', flow: true, href: STATEMENTS,
    keywords: ['ebitda', 'reported ebitda'],
    about: `EBITDA with government grants counted as income. Past years are the Reported EBITDA line of the statements. ${NO_DA}, plus grants.`,
    points: [
      ...statementPoints(ctx, isRow('reported-ebitda-incl-grants'), true),
      ...ytdPoint(ctx, ebitdaThisYear(ctx.ytd, true), true),
      ...monthPoints(ctx, [...commercial, ...grantLines, ...costLines]),
      ...projPoint(ctx, ebitdaThisYear(ctx.proj, true), true),
    ],
  });
  const cf = set ? cashFlow(set).rows : [];
  const cfo = cf.find((r) => /^cash flow from operating/i.test(r.label));
  const capex = set?.cashFlow.lines.find((l) => l.section === 'investing' && /capital expenditure|purchase of (p&e|property|plant|equipment)/i.test(l.label));
  add({
    id: 'operating-cash-flow', name: 'Operating cash flow', group: KEY, unit: 'money', flow: true, href: STATEMENTS,
    keywords: ['cfo', 'cash from operations', 'operating cash'],
    about: 'Cash that came in or went out from running the business during the year, from the filed cash flow statements. This year has no cash flow yet: the bank statement import will add it.',
    points: statementPoints(ctx, cfo, true),
  });
  if (set && cfo && capex) {
    add({
      id: 'fcf', name: 'Free cash flow', group: KEY, unit: 'money', flow: true, href: STATEMENTS,
      keywords: ['fcf', 'free cash', 'cash generation'],
      about: `Operating cash flow minus the money spent on equipment ("${capex.label}"): the cash the business produced or used after investing in itself. Only the filed cash flow statements have it; this year needs a cash flow, which the bank statement import will add.`,
      points: mainPeriods(set).flatMap((p) => {
        const o = cfo.values[p.id];
        if (!o) return [];
        const c = dec(capex.values[p.id]) ?? new Dec(0);
        return [{ period: p.label, months: p.months, value: o.amount.plus(c), basis: 'Filed accounts' as Basis, page: 'Statements', href: STATEMENTS }];
      }),
    });
  }

  const cashPoints: MetricPoint[] = [];
  if (set && cashLine) {
    for (const p of mainPeriods(set)) {
      const v = dec(cashLine.values[p.id]);
      if (v) cashPoints.push({ period: `End of ${p.label}`, months: null, value: v, basis: 'Filed accounts', page: 'Statements', href: STATEMENTS });
    }
  }
  if (pack?.cashEndOfYtd) cashPoints.push({ period: `End of ${ytdLabel(pack)}`, months: null, value: new Dec(pack.cashEndOfYtd), basis: 'Actual', page: 'Outlook', href: OUTLOOK });
  for (const m of pack?.months ?? []) {
    if (m.cash) cashPoints.push({ period: `End of ${monthName(m)}`, months: null, value: new Dec(m.cash), basis: 'Actual', page: 'Monthly', href: MONTHLY });
  }
  add({
    id: 'cash', name: 'Cash in the bank', group: KEY, unit: 'money', flow: false, href: pack ? MONTHLY : STATEMENTS,
    keywords: ['cash', 'bank', 'liquidity', 'cash balance', 'treasury'],
    about: 'Money in the bank at a date: the balance sheet at each year end, then the month-end balances of this year.',
    points: cashPoints,
  });

  // Burn: the average loss per month, worked out the same way for every period.
  const burnPoints: MetricPoint[] = [];
  const pbt = isRow('profit-loss-before-tax');
  for (const p of set ? mainPeriods(set) : []) {
    const v = pbt?.values[p.id];
    if (v && p.months) burnPoints.push({ period: p.label, months: null, value: Dec.max(v.amount.negated(), 0).dividedBy(p.months).toDecimalPlaces(2), basis: 'Filed accounts', page: 'Statements', href: STATEMENTS });
  }
  const rw = pack ? runway(pack) : null;
  if (pack && rw?.burnPerMonth) burnPoints.push({ period: ytdLabel(pack), months: null, value: rw.burnPerMonth.amount, basis: 'Actual', page: 'Year to date', href: YTD });
  add({
    id: 'burn', name: 'Monthly burn', group: KEY, unit: 'money', flow: false, href: YTD,
    keywords: ['burn', 'burn rate', 'cash burn', 'monthly loss'],
    about: 'Average loss per month: the loss of the period divided by its number of months. A profit counts as zero burn. It comes from the P&L, so it is not the cash actually spent.',
    points: burnPoints,
  });
  if (pack && rw?.months) {
    add({
      id: 'runway', name: 'Cash runway', group: KEY, unit: 'months', flow: false, href: '#/home',
      keywords: ['runway', 'months of cash', 'how long'],
      about: `How many months the latest cash would last at the current monthly burn. ${rw.cashSource}.`,
      points: [{ period: ytdLabel(pack), months: null, value: rw.months, basis: 'Actual', page: 'Snapshot', href: '#/home' }],
    });
  }
  const rate = pack && revenueRunRate(pack);
  if (rate) {
    add({
      id: 'run-rate', name: 'Revenue run rate (per year)', group: KEY, unit: 'money', flow: false, href: '#/home',
      keywords: ['run rate', 'annual run rate', 'arr', 'annualised revenue', 'pace'],
      about: `What a full year of commercial revenue would be at the present pace: ${rate.basis}, times twelve. It is not a forecast.`,
      points: [{ period: ytdLabel(pack), months: null, value: rate.perYear.amount, basis: 'Actual', page: 'Snapshot', href: '#/home' }],
    });
  }
  const pace = pack && cashPace(pack, lastFiledCash(set));
  if (pace) {
    add({
      id: 'cash-run-rate', name: 'Cash run rate (per month)', group: KEY, unit: 'money', flow: false, href: '#/home',
      keywords: ['cash run rate', 'cash burn', 'net burn', 'cash pace', 'run rate'],
      about: `How much the cash in the bank changes each month, ${pace.basis}. Negative means it goes down. It includes everything that went through the bank, also money raised and loans.`,
      points: [{ period: ytdLabel(pack), months: null, value: pace.perMonth.amount, basis: 'Actual', page: 'Snapshot', href: '#/home' }],
    });
  }
  if (pack) {
    const pipe = pipelineSummary(pack);
    add({
      id: 'pipeline-committed', name: 'Signed & ordered pipeline', group: KEY, unit: 'money', flow: false, href: '#/pipeline',
      keywords: ['pipeline', 'deals', 'orders', 'backlog', 'signed', 'committed', 'contracts'],
      about: `Value of the deals in the stages ticked as committed on the Pipeline page (${pipe.committed.deals} deals). It is a minimum contract value, not revenue until invoiced.`,
      points: [{ period: 'Today', months: null, value: pipe.committed.value.amount, basis: 'Actual', page: 'Pipeline', href: '#/pipeline' }],
    });
    add({
      id: 'pipeline-total', name: 'Total pipeline', group: KEY, unit: 'money', flow: false, href: '#/pipeline',
      keywords: ['pipeline', 'deals', 'opportunities'],
      about: `Value of every deal in the pipeline, whatever its stage (${pipe.total.deals} deals).`,
      points: [{ period: 'Today', months: null, value: pipe.total.value.amount, basis: 'Actual', page: 'Pipeline', href: '#/pipeline' }],
    });
  }

  // --- Operational KPIs.
  for (const k of pack?.kpis.filter((x) => !x.derived) ?? []) {
    const pts: MetricPoint[] = [];
    if (k.ytdActual !== null) pts.push({ period: ytdLabel(pack!), months: null, value: new Dec(k.ytdActual), basis: 'Actual', page: 'Outlook', href: OUTLOOK });
    for (const m of pack!.months) {
      const v = m.kpis[k.id];
      if (v != null) pts.push({ period: monthName(m), months: null, value: new Dec(v), basis: 'Actual', page: 'Monthly', href: MONTHLY });
    }
    if (k.target !== null) pts.push({ period: `${nextQuarterLabel(pack!)} target`, months: null, value: new Dec(k.target), basis: 'Target', page: 'Outlook', href: OUTLOOK });
    const latest = latestKpi(pack!, k.id);
    add({
      id: `kpi-${k.id}`, name: k.label, group: 'Operations', unit: 'count', flow: false, href: OUTLOOK,
      keywords: [k.unit, 'kpi', 'operations'],
      about: `${k.kind === 'flow' ? 'Adds up over the months' : 'A level at a date'}${k.unit ? `, counted in ${k.unit}` : ''}. Latest: ${latest.value ?? 'not entered'} (${latest.from}).`,
      points: pts,
    });
  }

  // --- Statement lines.
  const linked = new Set(['revenue', 'government-grants', 'gross-profit', 'profit-loss-before-tax', 'core-ebitda-excl-grants', 'reported-ebitda-incl-grants']);
  for (const r of is) {
    if (linked.has(r.id)) continue;
    add({
      id: `is-${r.id}`, name: r.label, group: 'Income statement', unit: 'money', flow: true, href: STATEMENTS, keywords: ['p&l', 'income statement'],
      about: r.kind === 'line' ? 'A line of the income statement, added up from the detailed P&L.' : 'A total of the income statement, worked out from the lines above it.',
      points: statementPoints(ctx, r, true),
    });
  }
  for (const r of bs) {
    if (r.kind === 'heading' || (cashLine && r.id === cashLine.id)) continue;
    add({
      id: `bs-${r.id}`, name: r.label, group: 'Balance sheet', unit: 'money', flow: false, href: STATEMENTS, keywords: ['balance sheet'],
      about: 'A balance-sheet figure: what the company held or owed at each year end.',
      points: statementPoints(ctx, r, false).map((p) => ({ ...p, period: `End of ${p.period}` })),
    });
  }
  for (const r of cf) {
    if (r.kind === 'heading' || r === cfo) continue;
    add({
      id: `cf-${r.id}`, name: r.label, group: 'Cash flow', unit: 'money', flow: true, href: STATEMENTS, keywords: ['cash flow'],
      about: 'A cash-flow figure: money that came in (positive) or went out (negative) during each year.',
      points: statementPoints(ctx, r, true),
    });
  }
  for (const d of set?.detail ?? []) {
    // A category with a single line of the same name (e.g. "Revenue") is already a figure of its own.
    const alone = set!.detail.filter((x) => x.category === d.category).length === 1;
    if (alone && slug(d.label) === slug(d.category)) continue;
    add({
      id: `pl-${d.id}`, name: d.label, group: 'Detailed P&L', unit: 'money', flow: true, href: STATEMENTS, keywords: [d.category],
      about: `A line of the detailed P&L, counted under ${d.category} in the income statement.`,
      points: statementPoints(ctx, { id: d.id, label: d.label, kind: 'line', values: Object.fromEntries((set?.periods ?? []).map((p) => [p.id, d.values[p.id] ? Money.of(d.values[p.id]!) : null])) }, true),
    });
  }

  // --- This year's lines and cost categories.
  const avg = pack ? outlook(pack) : null;
  for (const l of lines) {
    const projected = avg?.lines.find((x) => x.line.id === l.id)?.projected ?? null;
    add({
      id: `line-${l.id}`, name: l.label, group: 'This year by line', unit: 'money', flow: true, href: YTD,
      keywords: [l.kind === 'revenue' ? 'revenue' : 'cost', l.revenueType ?? '', l.costCategory ?? ''],
      about: `A ${l.kind === 'revenue' ? 'revenue' : 'cost'} line of this year (${l.kind === 'revenue' ? l.revenueType ?? 'Other' : l.costCategory ?? 'Uncategorised'}${l.oneOff ? ', one-off' : ''}): year to date, each month entered, and the projection.`,
      points: [...ytdPoint(ctx, new Dec(l.ytd), true), ...monthPoints(ctx, [l]), ...projPoint(ctx, projected, true)],
    });
  }
  const categories = [...new Set(costLines.map((l) => l.costCategory ?? 'Uncategorised'))];
  for (const c of categories) {
    const ls = costLines.filter((l) => (l.costCategory ?? 'Uncategorised') === c);
    const ytdSum = Money.sum(ls.map((l) => Money.of(l.ytd)));
    const projSum = avg ? Money.sum(ls.map((l) => avg.lines.find((x) => x.line.id === l.id)!.projected)) : null;
    add({
      id: `cat-${slug(c)}`, name: `${c} costs`, group: 'Cost categories', unit: 'money', flow: true, href: YTD,
      keywords: ['category', 'costs', c],
      about: `Every cost line of this year in the ${c} category added together.`,
      points: [...ytdPoint(ctx, ytdSum, true), ...monthPoints(ctx, ls), ...projPoint(ctx, projSum, true)],
    });
  }

  // --- Imported files: each becomes figures of its own.
  for (const ds of datasets) {
    const href = `#/imports/${encodeURIComponent(ds.id)}`;
    const page = 'Imported file';
    if (ds.kind === 'transactions') {
      const months = monthly(ds);
      const series = (pick: (m: (typeof months)[number]) => Money | null, prefix = ''): MetricPoint[] => months.flatMap((m) => {
        const v = pick(m);
        return v ? [{ period: `${prefix}${monthLabel(m.month)}`, months: prefix ? null : 1, value: v.amount, basis: 'Actual' as Basis, page, href }] : [];
      });
      const base = { group: ds.name, unit: 'money' as Unit, href, currency: ds.currency, keywords: ['bank', 'imported', 'statement', ds.name] };
      add({ ...base, id: `ds-${ds.id}-in`, name: `${ds.name}: money in`, flow: true, about: `Everything that came in each month, from the imported file “${ds.name}”.`, points: series((m) => m.moneyIn) });
      add({ ...base, id: `ds-${ds.id}-out`, name: `${ds.name}: money out`, flow: true, about: `Everything that went out each month (negative), from the imported file “${ds.name}”.`, points: series((m) => m.moneyOut) });
      add({ ...base, id: `ds-${ds.id}-net`, name: `${ds.name}: net cash flow`, flow: true, keywords: [...base.keywords, 'cash flow', 'net'], about: `Money in minus money out, each month, from the imported file “${ds.name}”.`, points: series((m) => m.net) });
      add({ ...base, id: `ds-${ds.id}-balance`, name: `${ds.name}: balance`, flow: false, keywords: [...base.keywords, 'balance', 'cash'], about: `The balance after the last line of each month, as written in the imported file “${ds.name}”.`, points: series((m) => m.closing, 'End of ') });
      const cats = byCategory(ds).filter((c) => c.category !== NO_CATEGORY);
      for (const c of cats) {
        const rows = ds.rows.filter((t) => (t.category?.trim() || NO_CATEGORY) === c.category);
        const points = months.flatMap((m) => {
          const inMonth = rows.filter((t) => t.date.startsWith(m.month));
          return inMonth.length ? [{ period: monthLabel(m.month), months: 1, value: Money.sum(inMonth.map((t) => Money.of(t.amount))).amount, basis: 'Actual' as Basis, page, href }] : [];
        });
        add({ ...base, id: `ds-${ds.id}-cat-${slug(c.category)}`, name: c.category, flow: true, keywords: [...base.keywords, 'category'], about: `Lines marked “${c.category}” in the imported file “${ds.name}”, added up each month.`, points });
      }
    } else {
      const flow = ds.periods.length > 0 && ds.periods.every((p) => p.months !== null);
      for (const l of ds.lines) {
        add({
          id: `ds-${ds.id}-${l.id}`, name: l.label, group: ds.name, unit: 'money', flow, href: `#/imports/${encodeURIComponent(ds.id)}`, currency: ds.currency,
          keywords: ['imported', ds.name],
          about: `A line of the imported file “${ds.name}”.`,
          points: ds.periods.flatMap((p) => {
            const v = l.values[p.key];
            return v == null ? [] : [{ period: p.label, months: flow ? p.months : null, value: new Dec(v), basis: 'Actual' as Basis, page, href }];
          }),
        });
      }
    }
  }
  return metrics;
}

/**
 * A number that puts period labels in time order, whatever their source:
 * FY2025 < Jan–Sep 2026 < Oct 2026 < Q4 2026 < Q4 2026 target. Unknown labels go last.
 */
export function periodSortKey(label: string): number {
  let s = label.replace(/^End of /, '').replace(/\s*\(open\)$/, '').trim();
  let extra = 0;
  if (/ target$/i.test(s)) { extra = 0.5; s = s.replace(/ target$/i, ''); }
  if (/^today$/i.test(s)) return 99_999_999;
  const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const yearMatch = /(?:FY\s?'?|\b)((?:19|20)\d{2}|\d{2})(?:[A-Z]?\b|$)/i.exec(s.replace(/–/g, '-'));
  if (!yearMatch) return 99_999_998;
  let year = Number(yearMatch[1]);
  if (year < 100) year += 2000;
  let month = 12;
  const named = [...s.toLowerCase().matchAll(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*/g)].map((m) => months.indexOf(m[1]!) + 1);
  if (named.length) month = named.at(-1)!;
  else if (/Q([1-4])/i.test(s)) month = Number(/Q([1-4])/i.exec(s)![1]) * 3;
  else if (/H([12])/i.test(s)) month = Number(/H([12])/i.exec(s)![1]) * 6;
  else if (/^\d{4}[-/](\d{1,2})$/.test(s)) month = Number(/^\d{4}[-/](\d{1,2})$/.exec(s)![1]);
  return year * 100 + month + extra;
}

// ---------- search ----------

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9%&]+/g, ' ').trim();
const words = (s: string) => norm(s).split(' ').filter(Boolean);

/** Best matches first: name matches beat keyword matches, key figures win ties. */
export function searchMetrics(metrics: Metric[], query: string, limit = 8): Metric[] {
  const q = words(query);
  if (!q.length) return [];
  const scored = metrics.flatMap((m) => {
    const name = norm(m.name);
    const nameWords = words(m.name);
    const extra = [...words(m.group), ...m.keywords.flatMap(words)];
    const inName = q.every((t) => nameWords.some((w) => w.startsWith(t)));
    const inAll = q.every((t) => nameWords.some((w) => w.startsWith(t)) || extra.some((w) => w.startsWith(t)));
    if (!inAll) return [];
    let score = inName ? 60 : 30;
    const joined = q.join(' ');
    if (name === joined) score = 100;
    else if (name.startsWith(joined)) score = 80;
    if (m.group === 'Key figures') score += 10;
    if (m.keywords.some((k) => norm(k) === joined)) score += 15;
    return [{ m, score }];
  });
  scored.sort((a, b) => b.score - a.score || a.m.name.length - b.m.name.length);
  return scored.slice(0, limit).map((s) => s.m);
}

/** The figure to show next to a name: for amounts that add up, the newest full period (year to date rather than one month). */
export function headlinePoint(m: Metric): MetricPoint | null {
  if (m.flow) {
    const periods = m.points.filter((p) => (p.basis === 'Actual' || p.basis === 'Filed accounts') && p.months && p.months > 1);
    if (periods.length) return periods.at(-1)!;
  }
  return latestPoint(m);
}

/** The newest actual (or filed) point, for previews. */
export function latestPoint(m: Metric): MetricPoint | null {
  return [...m.points].reverse().find((p) => p.basis === 'Actual' || p.basis === 'Filed accounts') ?? m.points.at(-1) ?? null;
}
