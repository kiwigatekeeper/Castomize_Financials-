import { Dec, Money, ratio } from '../domain/money';
import type { ManagementPack, PackLine, PackMonth } from '../domain/datasets';

/**
 * Investor-reporting calculations for the management pack. Each figure is
 * rebuilt from the line items, so changing one assumption updates everything.
 */

export const DIRECT_COSTS = 'Direct Costs';

export type Amounts = Record<string, Money>; // line id -> amount

export function ytdAmounts(pack: ManagementPack): Amounts {
  return Object.fromEntries(pack.lines.map((l) => [l.id, Money.of(l.ytd)]));
}

/** Projected amount for one line, following its rule. */
export function projectedAmount(line: PackLine, pack: ManagementPack, seen: Set<string> = new Set()): Money {
  const rule = line.projection;
  if (rule.mode === 'fixed') return Money.of(rule.amount);
  if (seen.has(line.id)) throw new Error(`"${line.label}" depends on itself through its projection rules.`);
  const base = pack.lines.find((l) => l.id === rule.baseLineId);
  if (!base) return Money.zero();
  seen.add(line.id);
  const baseAmount = projectedAmount(base, pack, seen).abs();
  // Why: a cost driven by sales is an expense, so it carries a minus sign.
  const value = baseAmount.times(rule.rate).round();
  return line.kind === 'cost' ? value.negated() : value;
}

export function projectedAmounts(pack: ManagementPack): Amounts {
  return Object.fromEntries(pack.lines.map((l) => [l.id, projectedAmount(l, pack)]));
}

export interface Summary {
  totalRevenue: Money;
  commercialRevenue: Money;
  grantRevenue: Money;
  otherRevenue: Money;
  directCosts: Money;
  grossProfit: Money;
  grossMargin: Dec | null; // gross profit ÷ commercial revenue
  costsByCategory: { category: string; amount: Money }[]; // excluding direct costs
  operatingCosts: Money; // excluding direct costs
  totalCosts: Money;
  result: Money; // profit / (loss) before tax
  oneOffCosts: Money; // shown positive: the amount added back
  resultExclOneOffs: Money;
  underlying: Money; // excl. one-offs and excl. grants
  commercialShare: Dec | null;
  resultMargin: Dec | null;
}

export function summarise(pack: ManagementPack, amounts: Amounts): Summary {
  const a = (l: PackLine) => amounts[l.id] ?? Money.zero();
  const rev = pack.lines.filter((l) => l.kind === 'revenue');
  const cost = pack.lines.filter((l) => l.kind === 'cost');
  const totalRevenue = Money.sum(rev.map(a));
  const commercialRevenue = Money.sum(rev.filter((l) => l.revenueType === 'Commercial').map(a));
  const grantRevenue = Money.sum(rev.filter((l) => l.revenueType === 'Grant').map(a));
  const otherRevenue = Money.sum(rev.filter((l) => l.revenueType !== 'Commercial' && l.revenueType !== 'Grant').map(a));
  const directCosts = Money.sum(cost.filter((l) => l.costCategory === DIRECT_COSTS).map(a));
  const grossProfit = commercialRevenue.plus(directCosts);
  const categories: string[] = [];
  for (const l of cost) if (l.costCategory !== DIRECT_COSTS && !categories.includes(l.costCategory ?? 'Uncategorised')) categories.push(l.costCategory ?? 'Uncategorised');
  const costsByCategory = categories.map((category) => ({
    category,
    amount: Money.sum(cost.filter((l) => (l.costCategory ?? 'Uncategorised') === category).map(a)),
  }));
  const operatingCosts = Money.sum(costsByCategory.map((c) => c.amount));
  const totalCosts = directCosts.plus(operatingCosts);
  const result = totalRevenue.plus(totalCosts);
  const oneOffCosts = Money.sum(cost.filter((l) => l.oneOff).map(a)).negated();
  const resultExclOneOffs = result.plus(oneOffCosts);
  return {
    totalRevenue, commercialRevenue, grantRevenue, otherRevenue, directCosts, grossProfit,
    grossMargin: ratio(grossProfit, commercialRevenue),
    costsByCategory, operatingCosts, totalCosts, result, oneOffCosts, resultExclOneOffs,
    underlying: resultExclOneOffs.minus(grantRevenue),
    commercialShare: ratio(commercialRevenue, totalRevenue),
    resultMargin: ratio(result, totalRevenue),
  };
}

export function perMonth(amount: Money, months: number): Money | null {
  return months > 0 ? amount.dividedBy(String(months)).round() : null;
}

// ---------- Cash and runway ----------

export interface Runway {
  cash: Money | null;
  cashSource: string;
  burnPerMonth: Money | null; // average net burn, from the P&L loss
  months: Dec | null;
  basisNote: string;
}

/** Latest month that has a cash balance, closed months first. */
export function latestCashMonth(pack: ManagementPack): PackMonth | null {
  const withCash = pack.months.filter((m) => m.cash !== null);
  const closed = withCash.filter((m) => m.status === 'Closed');
  return (closed.length ? closed : withCash).at(-1) ?? null;
}

export function runway(pack: ManagementPack): Runway {
  const ytd = summarise(pack, ytdAmounts(pack));
  const burn = pack.ytdMonths > 0 ? ytd.result.negated().max(Money.zero()).dividedBy(String(pack.ytdMonths)).round() : null;
  let cash: Money | null = null;
  let cashSource = 'No cash balance entered yet';
  if (pack.cashEndOfYtd !== null) {
    cash = Money.of(pack.cashEndOfYtd);
    cashSource = 'Cash at the end of the YTD period (Inputs)';
  } else {
    const m = latestCashMonth(pack);
    if (m?.cash) {
      cash = Money.of(m.cash);
      cashSource = `Month-end cash for ${monthLabel(m.month)}${m.status === 'Open' ? ' (month still open)' : ''}`;
    }
  }
  const months = cash && burn && burn.isPositive() ? cash.amount.dividedBy(burn.amount) : null;
  return {
    cash, cashSource, burnPerMonth: burn, months,
    basisNote: 'Burn = average monthly loss over the YTD months (a P&L figure, not actual cash out).',
  };
}

// ---------- Next-quarter outlook ----------

export interface OutlookLine {
  line: PackLine;
  ytdAvgPerQuarter: Money;
  projected: Money;
  change: Money;
  changePct: Dec | null;
}

export interface Outlook {
  lines: OutlookLine[];
  ytdAvg: Summary;
  projected: Summary;
  revenueGrowth: Dec | null;
}

export function ytdAveragePerQuarter(pack: ManagementPack): Amounts {
  const out: Amounts = {};
  for (const l of pack.lines) {
    out[l.id] = pack.ytdMonths > 0
      ? Money.of(l.ytd).times(String(pack.monthsInQuarter)).dividedBy(String(pack.ytdMonths)).round()
      : Money.zero();
  }
  return out;
}

export function outlook(pack: ManagementPack): Outlook {
  const avg = ytdAveragePerQuarter(pack);
  const proj = projectedAmounts(pack);
  const lines = pack.lines.map((line) => {
    const a = avg[line.id]!;
    const p = proj[line.id]!;
    const change = p.minus(a);
    return { line, ytdAvgPerQuarter: a, projected: p, change, changePct: a.isZero() ? null : change.amount.dividedBy(a.amount.abs()) };
  });
  const ytdAvg = summarise(pack, avg);
  const projected = summarise(pack, proj);
  const growth = ytdAvg.totalRevenue.isZero() ? null : projected.totalRevenue.minus(ytdAvg.totalRevenue).amount.dividedBy(ytdAvg.totalRevenue.amount.abs());
  return { lines, ytdAvg, projected, revenueGrowth: growth };
}

// ---------- Monthly tracker ----------

export interface TrackerLine {
  line: PackLine;
  byMonth: (Money | null)[];
  quarterActual: Money;
  projection: Money;
  difference: Money;
  share: Dec | null; // actual ÷ projection
}

export interface Tracker {
  months: PackMonth[];
  lines: TrackerLine[];
  closedCount: number;
  revenue: { byMonth: Money[]; actual: Money; projection: Money };
  costs: { byMonth: Money[]; actual: Money; projection: Money };
  result: { byMonth: Money[]; actual: Money; projection: Money };
}

export function tracker(pack: ManagementPack): Tracker {
  const proj = projectedAmounts(pack);
  const lines = pack.lines.map((line) => {
    const byMonth = pack.months.map((m) => (m.values[line.id] != null ? Money.of(m.values[line.id]!) : null));
    const quarterActual = Money.sum(byMonth.map((x) => x ?? Money.zero()));
    const projection = proj[line.id]!;
    return { line, byMonth, quarterActual, projection, difference: quarterActual.minus(projection), share: ratio(quarterActual, projection) };
  });
  const totals = (kind: 'revenue' | 'cost') => {
    const ls = lines.filter((l) => l.line.kind === kind);
    return {
      byMonth: pack.months.map((_, i) => Money.sum(ls.map((l) => l.byMonth[i] ?? Money.zero()))),
      actual: Money.sum(ls.map((l) => l.quarterActual)),
      projection: Money.sum(ls.map((l) => l.projection)),
    };
  };
  const revenue = totals('revenue');
  const costs = totals('cost');
  return {
    months: pack.months,
    lines,
    closedCount: pack.months.filter((m) => m.status === 'Closed').length,
    revenue,
    costs,
    result: {
      byMonth: revenue.byMonth.map((r, i) => r.plus(costs.byMonth[i]!)),
      actual: revenue.actual.plus(costs.actual),
      projection: revenue.projection.plus(costs.projection),
    },
  };
}

/** Latest value of a KPI: the newest month that has one, otherwise the Inputs figure. */
export function latestKpi(pack: ManagementPack, kpiId: string): { value: string | null; from: string } {
  const kpi = pack.kpis.find((k) => k.id === kpiId);
  if (!kpi) return { value: null, from: '' };
  if (kpi.kind === 'flow') {
    const monthsWith = pack.months.filter((m) => m.kpis[kpiId] != null);
    const monthSum = monthsWith.reduce((t, m) => t.plus(new Dec(m.kpis[kpiId]!)), new Dec(0));
    if (kpi.ytdActual === null && monthsWith.length === 0) return { value: null, from: 'not entered' };
    const total = new Dec(kpi.ytdActual ?? '0').plus(monthSum);
    return { value: total.toString(), from: kpi.ytdActual === null ? 'months only (YTD figure missing)' : 'YTD + months' };
  }
  const latest = pack.months.filter((m) => m.kpis[kpiId] != null).at(-1);
  if (latest) return { value: latest.kpis[kpiId]!, from: monthLabel(latest.month) };
  return { value: kpi.ytdActual, from: 'Inputs' };
}

// ---------- Pipeline ----------

export interface StageSummary {
  stage: string;
  deals: number;
  units: Dec;
  value: Money;
  committed: boolean;
}

export function pipelineSummary(pack: ManagementPack): { stages: StageSummary[]; committed: StageSummary; total: StageSummary } {
  const stages = pack.pipeline.stages.map((stage) => {
    const ds = pack.pipeline.deals.filter((d) => d.stage === stage);
    return {
      stage,
      deals: ds.length,
      units: ds.reduce((t, d) => t.plus(new Dec(d.units ?? '0')), new Dec(0)),
      value: Money.sum(ds.map((d) => Money.of(d.value ?? '0'))),
      committed: pack.pipeline.committedStages.includes(stage),
    };
  });
  const add = (label: string, xs: StageSummary[], committed: boolean): StageSummary => ({
    stage: label,
    deals: xs.reduce((t, s) => t + s.deals, 0),
    units: xs.reduce((t, s) => t.plus(s.units), new Dec(0)),
    value: Money.sum(xs.map((s) => s.value)),
    committed,
  });
  return { stages, committed: add('Signed & ordered', stages.filter((s) => s.committed), true), total: add('Total pipeline', stages, false) };
}

// ---------- Labels ----------

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function monthLabel(yyyyMm: string): string {
  const [y, mo] = yyyyMm.split('-');
  return `${MONTHS[Number(mo) - 1]} ${y}`;
}

export function ytdLabel(pack: ManagementPack): string {
  return pack.ytdMonths > 0 ? `Jan–${MONTHS[pack.ytdMonths - 1]} ${pack.fiscalYear}` : `${pack.fiscalYear} YTD`;
}

export function nextQuarterLabel(pack: ManagementPack): string {
  const q = Math.floor(pack.ytdMonths / 3) + 1;
  return q <= 4 ? `Q${q} ${pack.fiscalYear}` : `Q1 ${pack.fiscalYear + 1}`;
}
