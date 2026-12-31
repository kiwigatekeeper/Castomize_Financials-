import { Money } from '../../domain/money';
import { crossChecks, historicalChecks, packChecks } from '../../reporting/checks';
import { fmtK, fmtMonths, fmtPct, fmtQty } from '../../reporting/format';
import { headlinePoint, buildMetrics, lastFiledCash } from '../../reporting/metrics';
import { incomeStatement, mainPeriods } from '../../reporting/historical';
import {
  cashPace, hasYtd, latestKpi, nextQuarterLabel, outlook, pipelineSummary, revenueRunRate, runway, summarise, tracker, ytdAmounts, ytdLabel,
} from '../../reporting/management';
import { app } from '../app';
import { card, chart, checkBadge, emptyState, group, kpi, note, page, palette, toNumber } from '../components';
import { h } from '../dom';
import { words } from '../words';

export function homeScreen(): HTMLElement {
  const { pack, historical } = app.state;
  if (!pack && !historical) {
    return page('Welcome', null, emptyState(
      'No numbers yet. Feed me a document!',
      words.welcome,
      { label: 'Import a file', href: '#/imports' }));
  }

  const checks = [
    ...(historical ? historicalChecks(historical) : []),
    ...(pack ? packChecks(pack) : []),
    ...(historical && pack ? crossChecks(historical, pack) : []),
  ];

  const blocks: HTMLElement[] = [];
  if (pack) {
    const rate = revenueRunRate(pack);
    const pace = cashPace(pack, lastFiledCash(historical));
    const cash = pace?.latest ?? runway(pack).cash;
    if (rate || pace || cash) {
      blocks.push(group('Run rate and cash',
        h('div', { class: 'kpis' },
          rate ? kpi('Revenue run rate, per year', fmtK(rate.perYear), `${fmtK(rate.perMonth)} a month × 12: ${rate.basis}`) : null,
          cash ? kpi('Cash in the bank', fmtK(cash), pace ? `Latest balance, ${pace.basis.split(' to ').at(-1)}` : runway(pack).cashSource) : null,
          pace ? kpi('Cash run rate, per month', `${pace.perMonth.isPositive() ? '+' : ''}${fmtK(pace.perMonth)}`, `Change in the bank balance ${pace.basis}${pace.months ? `. At this pace the cash lasts ${fmtMonths(pace.months)}` : ''}`, pace.perMonth.isNegative() ? 'bad' : 'good') : null),
        pace ? note('The cash run rate compares bank balances, so it includes money raised and loans. Cash runway below uses the loss of the P&L instead.') : null));
    }
  }
  if (pack && (hasYtd(pack) || pack.kpis.length || pack.months.some((m) => Object.keys(m.values).length))) {
    const ytd = summarise(pack, ytdAmounts(pack));
    const rw = runway(pack);
    const tr = tracker(pack);
    const out = outlook(pack);
    const pipe = pipelineSummary(pack);
    blocks.push(group('Financial progress',
      h('div', { class: 'kpis' },
        !hasYtd(pack) ? null : kpi(`Commercial revenue (${ytdLabel(pack)})`, fmtK(ytd.commercialRevenue), `${fmtPct(ytd.commercialShare, 0)} of total revenue`),
        !hasYtd(pack) ? null : kpi(`Gross margin (${ytdLabel(pack)})`, fmtPct(ytd.grossMargin), 'Commercial revenue less direct costs'),
                tr.revenue.actual.isZero() && tr.revenue.projection.isZero() ? null : kpi(`${nextQuarterLabel(pack)} revenue to date`, fmtK(tr.revenue.actual), tr.revenue.projection.isZero() ? 'No projection yet: add one in Outlook' : `${fmtPct(tr.revenue.actual.amount.dividedBy(tr.revenue.projection.amount), 0)} of the ${fmtK(tr.revenue.projection)} projection`),
        kpi('Cash runway', fmtMonths(rw.months), rw.cash ? `${fmtK(rw.cash)} ÷ ${fmtK(rw.burnPerMonth)} average monthly loss` : rw.cashSource, rw.months && rw.months.lessThan(6) ? 'bad' : undefined)),
      note(`Runway: ${rw.cashSource}. ${rw.basisNote}`)));

    if (pack.kpis.some((k) => !k.derived) || pack.pipeline.deals.length) blocks.push(group('Operational progress',
      h('div', { class: 'kpis' },
        ...pack.kpis.filter((k) => !k.derived).map((k) => {
          const v = latestKpi(pack, k.id);
          const show = (x: string | null) => (x === null ? '–' : k.unit === 'S$' ? fmtK(Money.of(x)) : k.unit === '%' ? `${fmtQty(x, 1)}%` : k.unit === 'months' ? `${fmtQty(x, 1)} months` : fmtQty(x));
          const target = k.target ? ` · target ${show(k.target)}` : '';
          return kpi(k.label, show(v.value), `${v.from === 'Inputs' && pack.sourceName === 'Imported files' ? `End of ${ytdLabel(pack)}` : v.from}${target}`);
        }),
        !pack.pipeline.deals.length ? null : kpi('Signed & ordered pipeline', fmtK(pipe.committed.value), `${pipe.committed.deals} deals, ${fmtQty(pipe.committed.units)} units`))));

    // Compare against the FILED prior-year revenue when the statements are loaded.
    const bars: { label: string; value: Money }[] = [];
    if (historical) {
      const last = mainPeriods(historical).at(-1);
      const rev = last ? incomeStatement(historical).find((r) => r.id === 'revenue')?.values[last.id] : null;
      if (last && rev) bars.push({ label: `${last.label}, ${last.months ?? 12} months (filed)`, value: rev });
    }
    bars.push({ label: `${ytdLabel(pack)}, ${pack.ytdMonths} months`, value: ytd.commercialRevenue });
    bars.push({ label: `${nextQuarterLabel(pack)} projection, ${pack.monthsInQuarter} months`, value: out.projected.commercialRevenue });
    if (hasYtd(pack)) blocks.push(h('div', { class: 'grid-2' },
      card('Commercial revenue',
        chart({
          type: 'bar',
          data: { labels: bars.map((b) => b.label), datasets: [{ label: 'S$', data: bars.map((b) => toNumber(b.value)), backgroundColor: palette()[0] }] },
          options: { plugins: { legend: { display: false } } },
        })),
      card('Profit / (loss)',
        chart({
          type: 'bar',
          data: {
            labels: [`${ytdLabel(pack)} reported (${pack.ytdMonths} mo.)`, 'Excl. one-off costs', 'Excl. one-offs and grants', `${nextQuarterLabel(pack)} projection (${pack.monthsInQuarter} mo.)`],
            datasets: [{ label: 'S$', data: [ytd.result, ytd.resultExclOneOffs, ytd.underlying, out.projected.result].map(toNumber), backgroundColor: [palette()[3], palette()[1], palette()[4], palette()[0]] }],
          },
          options: { indexAxis: 'y', plugins: { legend: { display: false } } },
        }),
        note('Bars cover different lengths of time: compare them with care.'))));
  } else if (historical) {
    // Only past years: their latest figures, rather than an empty page.
    const wanted: [string, string][] = [['revenue', 'Revenue'], ['gross-margin', 'Gross margin'], ['profit', 'Profit / (loss) before tax'], ['cash', 'Cash in the bank'], ['burn', 'Average monthly loss']];
    const metrics = buildMetrics(historical, null);
    const tiles = wanted.flatMap(([id, label]) => {
      const p = metrics.filter((m) => m.id === id).map((m) => headlinePoint(m))[0];
      return p ? [kpi(label, id === 'gross-margin' ? fmtPct(p.value) : fmtK(Money.of(p.value)), p.period)] : [];
    });
    if (tiles.length) blocks.push(group('Latest filed year', h('div', { class: 'kpis' }, tiles)));
    blocks.push(note('To see this year’s run rate, burn and runway, bring in this year’s figures under Import a file: a P&L for the year so far, or a bank statement.'));
  }

  return page('Investor snapshot',
    [checkBadge(checks), h('a', { class: 'button small', href: '#/report' }, 'Export PDF report')],
    ...blocks);
}
