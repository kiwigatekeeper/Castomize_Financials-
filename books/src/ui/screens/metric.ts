import { Dec, Money } from '../../domain/money';
import { fmtK, fmtMoney, fmtMonths, fmtPct, fmtQty, inCurrency } from '../../reporting/format';
import { latestPoint, type Basis, type Metric, type MetricPoint, type Unit } from '../../reporting/metrics';
import { allMetrics } from '../app';
import { card, chart, emptyState, kpi, note, page, table } from '../components';
import { h } from '../dom';

/** A figure written the way its unit needs: an amount in its currency, %, a count or months. */
export function fmtMetric(of: Unit | { unit: Unit; currency?: string }, v: Dec | null, short = false): string {
  if (v === null) return '–';
  const unit = typeof of === 'string' ? of : of.unit;
  const currency = typeof of === 'string' ? undefined : of.currency;
  switch (unit) {
    case 'money': return inCurrency(short && v.abs().greaterThanOrEqualTo(1000) ? fmtK(Money.of(v)) : fmtMoney(Money.of(v), { decimals: 0 }), currency);
    case 'percent': return fmtPct(v);
    case 'count': return fmtQty(v);
    case 'months': return fmtMonths(v);
  }
}

export const BASIS_COLOUR: Record<Basis, string> = { 'Filed accounts': '--c1', Actual: '--c5', Projection: '--c2', Target: '--pink' };
const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

const perMonth = (p: MetricPoint): Dec | null => (p.months ? p.value.dividedBy(p.months).toDecimalPlaces(2) : null);
/** Percentage change; left out when the starting point is so small that the percentage means nothing. */
const change = (from: Dec, to: Dec): Dec | null => {
  if (from.isZero()) return null;
  const c = to.minus(from).dividedBy(from.abs());
  return c.abs().greaterThan(10) ? null : c;
};
const signed = (d: Dec | null) => (d === null ? '' : `${d.isNegative() ? '' : '+'}${fmtPct(d, 0).replace(/^\((.*)\)$/, '-$1')}`);

/** Per-month or total, remembered for each figure while the app is open. */
const modes = new Map<string, 'month' | 'total'>();

function tiles(m: Metric): HTMLElement {
  const out: HTMLElement[] = [];
  const latest = latestPoint(m);
  if (latest) out.push(kpi(`Latest: ${latest.period}`, fmtMetric(m, latest.value, true), `${latest.basis}${latest.months && latest.months > 1 ? `, ${latest.months} months` : ''}`));

  const history = m.points.filter((p) => p.basis === 'Filed accounts' || p.basis === 'Actual');
  if (m.flow) {
    // Compare like with like: the average per month of the last two periods of several months.
    const periods = history.filter((p) => p.months && p.months > 1);
    const last = periods.at(-1);
    const prev = periods.at(-2);
    if (last) {
      const lastPm = perMonth(last)!;
      const prevPm = prev ? perMonth(prev) : null;
      out.push(kpi(`Per month, ${last.period}`, fmtMetric(m, lastPm, true),
        prev && prevPm ? `${signed(change(prevPm, lastPm))} vs ${fmtMetric(m, prevPm, true)} a month in ${prev.period}`.trim() : `Average over ${last.months} months`));
    }
  } else if (history.length >= 2) {
    const [prev, last] = history.slice(-2) as [MetricPoint, MetricPoint];
    out.push(kpi(`Change since ${prev.period.replace(/^End of /, '')}`, m.unit === 'percent' ? `${signed(last.value.minus(prev.value)).replace('%', '')} pts` : fmtMetric(m, last.value.minus(prev.value), true),
      m.unit === 'percent' ? `${fmtPct(prev.value)} → ${fmtPct(last.value)}` : `${signed(change(prev.value, last.value))} ${fmtMetric(m, prev.value, true)} → ${fmtMetric(m, last.value, true)}`.trim()));
  }
  const proj = m.points.find((p) => p.basis === 'Projection');
  if (proj) out.push(kpi(`Projection: ${proj.period}`, fmtMetric(m, proj.value, true), m.flow && proj.months ? `${fmtMetric(m, perMonth(proj), true)} a month` : 'from the Outlook assumptions'));
  const target = m.points.find((p) => p.basis === 'Target');
  if (target) {
    const share = latest && !target.value.isZero() ? latest.value.dividedBy(target.value) : null;
    out.push(kpi(target.period, fmtMetric(m, target.value, true), share ? `${fmtPct(share, 0)} reached so far` : 'target'));
  }
  return h('div', { class: 'kpis' }, out);
}

function overTime(m: Metric, rerender: () => void): HTMLElement | null {
  if (m.points.length < 2) return null;
  const lengths = new Set(m.points.map((p) => p.months).filter(Boolean));
  const canPerMonth = m.flow && m.points.every((p) => p.months);
  const mode = canPerMonth ? modes.get(m.id) ?? (lengths.size > 1 ? 'month' : 'total') : 'total';
  const scale = m.unit === 'percent' ? 100 : 1;
  const values = m.points.map((p) => (mode === 'month' ? perMonth(p) : p.value)?.times(scale).toNumber() ?? null);
  const tabs = canPerMonth ? h('div', { class: 'tabs', role: 'tablist' },
    ([['month', 'Per month'], ['total', 'Total for each period']] as const).map(([id, label]) =>
      h('button', { role: 'tab', class: `tab ${mode === id ? 'active' : ''}`, 'aria-selected': String(mode === id), onclick: () => { modes.set(m.id, id); rerender(); } }, label))) : null;
  const bases = [...new Set(m.points.map((p) => p.basis))];
  return card('Over time',
    tabs ? h('div', { class: 'toolbar' }, tabs) : null,
    chart({
      type: 'bar',
      data: { labels: m.points.map((p) => p.period), datasets: [{ label: m.name, data: values, backgroundColor: m.points.map((p) => css(BASIS_COLOUR[p.basis])) }] },
      options: {
        plugins: { legend: { display: false } },
        ...(m.unit === 'percent' ? { scales: { y: { ticks: { callback: (v: number | string) => `${v}%` } } } } : {}),
      },
    }, 300),
    h('div', { class: 'legend' }, bases.map((b) => h('span', null, h('span', { class: 'swatch', style: `background: var(${BASIS_COLOUR[b]})` }), b))),
    m.flow && lengths.size > 1 ? note(`The periods are not the same length (${[...lengths].join(', ')} months), so “Per month” is the fair comparison.`) : null);
}

export function metricScreen(rerender: () => void, param = ''): HTMLElement {
  const metrics = allMetrics();
  const m = metrics.find((x) => x.id === param);
  if (!m) {
    return page('Figure not found', null, emptyState(
      metrics.length ? 'This figure is not in your numbers' : 'No numbers yet',
      metrics.length ? 'Use the search bar at the top to find another one, for example revenue, cash or burn.' : 'Load your spreadsheets first; then every figure can be searched.',
      metrics.length ? undefined : { label: 'Load spreadsheets', href: '#/data' }));
  }
  const related = metrics.filter((x) => x.group === m.group && x.id !== m.id).slice(0, 14);
  const pageName = m.points[0]?.page ?? '';
  return page(m.name,
    [h('span', { class: 'pill pill-info' }, m.group), h('a', { class: 'button small', href: m.href }, `Open ${m.href === '#/statements' ? 'Statements' : m.href === '#/home' ? 'Snapshot' : pageName || 'the page'}`)],
    tiles(m),
    card('What this figure means',
      h('p', null, m.about),
      related.length ? h('div', null,
        h('h3', null, `More in ${m.group}`),
        h('div', { class: 'chips' }, related.map((r) => h('a', { class: 'chip', href: `#/metric/${encodeURIComponent(r.id)}` }, r.name)))) : null),
    overTime(m, rerender),
    card('Every figure',
      table<MetricPoint>([
        { label: 'Period', value: (p) => p.period },
        { label: 'Basis', value: (p) => h('span', { class: 'basis' }, h('span', { class: 'swatch', style: `background: var(${BASIS_COLOUR[p.basis]})` }), p.basis) },
        ...(m.flow ? [{ label: 'Months', numeric: true, value: (p: MetricPoint) => (p.months ? String(p.months) : '–') }] : []),
        { label: 'Value', numeric: true, value: (p) => h('span', { class: p.value.isNegative() ? 'neg' : '' }, fmtMetric(m, p.value)) },
        ...(m.flow ? [{ label: 'Per month', numeric: true, value: (p: MetricPoint) => { const v = perMonth(p); return h('span', { class: v?.isNegative() ? 'neg' : '' }, fmtMetric(m, v)); } }] : []),
        { label: 'Page', value: (p) => h('a', { href: p.href }, p.page) },
      ], m.points)));
}
