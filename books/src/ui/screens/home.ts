import { Money } from '../../domain/money';
import { crossChecks, historicalChecks, packChecks } from '../../reporting/checks';
import { fmtK, fmtMonths, fmtPct, fmtQty } from '../../reporting/format';
import { incomeStatement, mainPeriods } from '../../reporting/historical';
import {
  latestKpi, nextQuarterLabel, outlook, pipelineSummary, runway, summarise, tracker, ytdAmounts, ytdLabel,
} from '../../reporting/management';
import { app, companyName } from '../app';
import { card, chart, checkBadge, emptyState, kpi, note, page, palette, sourceLine, toNumber } from '../components';
import { h } from '../dom';

export function homeScreen(): HTMLElement {
  const { pack, historical } = app.state;
  if (!pack && !historical) {
    return page('Welcome 👋', null, emptyState(
      'No numbers yet. Feed me a spreadsheet!',
      'Load your financial statements and your YTD / projections workbook. They are read right here in your browser and never leave this computer.',
      { label: 'Load spreadsheets', href: '#/data' }));
  }

  const checks = [
    ...(historical ? historicalChecks(historical) : []),
    ...(pack ? packChecks(pack) : []),
    ...(historical && pack ? crossChecks(historical, pack) : []),
  ];

  const blocks: HTMLElement[] = [];
  if (pack) {
    const ytd = summarise(pack, ytdAmounts(pack));
    const rw = runway(pack);
    const tr = tracker(pack);
    const out = outlook(pack);
    const pipe = pipelineSummary(pack);
    blocks.push(card('Financial progress',
      h('div', { class: 'kpis' },
        kpi(`Commercial revenue (${ytdLabel(pack)})`, fmtK(ytd.commercialRevenue), `${fmtPct(ytd.commercialShare, 0)} of total revenue`),
        kpi(`Gross margin (${ytdLabel(pack)})`, fmtPct(ytd.grossMargin), 'Commercial revenue less direct costs'),
        kpi(`${nextQuarterLabel(pack)} revenue to date`, fmtK(tr.revenue.actual), `${fmtPct(tr.revenue.projection.isZero() ? null : tr.revenue.actual.amount.dividedBy(tr.revenue.projection.amount), 0)} of the ${fmtK(tr.revenue.projection)} projection`),
        kpi('Cash runway', fmtMonths(rw.months), rw.cash ? `${fmtK(rw.cash)} ÷ ${fmtK(rw.burnPerMonth)} average monthly loss` : rw.cashSource, rw.months && rw.months.lessThan(6) ? 'bad' : undefined)),
      note(`Runway: ${rw.cashSource}. ${rw.basisNote}`)));

    blocks.push(card('Operational progress',
      h('div', { class: 'kpis' },
        ...pack.kpis.filter((k) => !k.derived).map((k) => {
          const v = latestKpi(pack, k.id);
          const target = k.target ? ` · target ${fmtQty(k.target)}` : '';
          return kpi(k.label, fmtQty(v.value), `${v.from}${target}`);
        }),
        kpi('Signed & ordered pipeline', fmtK(pipe.committed.value), `${pipe.committed.deals} deals, ${fmtQty(pipe.committed.units)} units`))));

    // Compare against the FILED prior-year revenue when the statements are loaded.
    const bars: { label: string; value: Money }[] = [];
    if (historical) {
      const last = mainPeriods(historical).at(-1);
      const rev = last ? incomeStatement(historical).find((r) => r.id === 'revenue')?.values[last.id] : null;
      if (last && rev) bars.push({ label: `${last.label}, ${last.months ?? 12} months (filed)`, value: rev });
    }
    bars.push({ label: `${ytdLabel(pack)}, ${pack.ytdMonths} months`, value: ytd.commercialRevenue });
    bars.push({ label: `${nextQuarterLabel(pack)} projection, ${pack.monthsInQuarter} months`, value: out.projected.commercialRevenue });
    blocks.push(h('div', { class: 'grid-2' },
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
    blocks.push(sourceLine(pack.sourceName, pack.importedAt));
  } else {
    blocks.push(note('Load the YTD / projections workbook to see this year’s snapshot.', 'warn'));
  }

  return page(`${companyName()} · Investor snapshot`,
    h('span', null, checkBadge(checks), ' ', h('button', { class: 'button small', onclick: () => window.print() }, 'Print / save as PDF')),
    ...blocks);
}
