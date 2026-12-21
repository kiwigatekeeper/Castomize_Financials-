import { ratio, type Money } from '../../domain/money';
import { fmtK, fmtMonths, fmtPct } from '../../reporting/format';
import { perMonth, runway, summarise, ytdAmounts, ytdLabel } from '../../reporting/management';
import { app } from '../app';
import { card, chart, emptyState, kpi, moneyCell, note, page, palette, sourceLine, table, toNumber } from '../components';
import { h } from '../dom';

interface PnlRow { label: string; amount: Money; kind?: 'subtotal' | 'total' | 'pct'; pct?: string }

export function ytdScreen(): HTMLElement {
  const pack = app.state.pack;
  if (!pack) return page('Year to date', null, emptyState('No YTD figures loaded', 'Import the YTD / projections workbook.', { label: 'Load spreadsheets', href: '#/data' }));
  const d = app.state.settings.tableDecimals;
  const s = summarise(pack, ytdAmounts(pack));
  const months = pack.ytdMonths;
  const rw = runway(pack);

  const rows: PnlRow[] = [
    { label: 'Commercial revenue', amount: s.commercialRevenue },
    { label: 'Direct costs', amount: s.directCosts },
    { label: 'Gross profit', amount: s.grossProfit, kind: 'subtotal' },
    { label: 'Grant revenue', amount: s.grantRevenue },
    { label: 'Other revenue', amount: s.otherRevenue },
    ...s.costsByCategory.map((c) => ({ label: c.category, amount: c.amount })),
    { label: 'Profit / (loss), reported', amount: s.result, kind: 'total' as const },
    { label: 'Add back: one-off costs', amount: s.oneOffCosts },
    { label: 'Profit / (loss) excl. one-off costs', amount: s.resultExclOneOffs, kind: 'subtotal' as const },
    { label: 'Excl. one-offs and excl. grants (underlying)', amount: s.underlying, kind: 'subtotal' as const },
  ];

  const amounts = ytdAmounts(pack);
  const revLines = pack.lines.filter((l) => l.kind === 'revenue');
  const pal = palette();

  return page(`Year to date · ${ytdLabel(pack)}`, `${months} months · S$ · income positive, costs negative`,
    h('div', { class: 'kpis' },
      kpi('Total revenue', fmtK(s.totalRevenue), `${fmtK(perMonth(s.totalRevenue, months))} a month on average`),
      kpi('Gross margin', fmtPct(s.grossMargin), 'On commercial revenue'),
      kpi('Profit / (loss)', fmtK(s.result), `${fmtPct(s.resultMargin, 0)} of revenue`, s.result.isNegative() ? 'bad' : 'good'),
      kpi('Average net burn', fmtK(rw.burnPerMonth), 'a month'),
      kpi('Runway', fmtMonths(rw.months), rw.cashSource)),
    card('Summary P&L',
      table<PnlRow>([
        { label: '', value: (r) => r.label },
        { label: 'YTD', numeric: true, value: (r) => moneyCell(r.amount, d) },
        { label: 'Monthly average', numeric: true, value: (r) => moneyCell(perMonth(r.amount, months), d) },
        { label: '% of total revenue', numeric: true, value: (r) => fmtPct(ratio(r.amount, s.totalRevenue)) },
      ], rows, (r) => (r.kind ? `row-${r.kind}` : '')),
      note(`Gross margin uses commercial revenue only, so grants do not flatter it. One-off costs are the lines ticked "one-off" in Outlook.`)),
    h('div', { class: 'grid-2' },
      card('Where revenue came from',
        chart({
          type: 'doughnut',
          data: { labels: revLines.map((l) => l.label), datasets: [{ data: revLines.map((l) => toNumber(amounts[l.id]!)), backgroundColor: pal }] },
          options: { plugins: { legend: { position: 'bottom' } } },
        }),
        table([
          { label: 'Revenue line', value: (l: typeof revLines[number]) => l.label },
          { label: 'Type', value: (l) => l.revenueType ?? '' },
          { label: 'YTD', numeric: true, value: (l) => moneyCell(amounts[l.id]!, d) },
          { label: 'Mix', numeric: true, value: (l) => fmtPct(ratio(amounts[l.id]!, s.totalRevenue)) },
        ], revLines)),
      card('Where the money went',
        chart({
          type: 'bar',
          data: {
            labels: [{ category: 'Direct Costs', amount: s.directCosts }, ...s.costsByCategory].map((c) => c.category),
            datasets: [{ label: 'S$', data: [{ category: 'Direct Costs', amount: s.directCosts }, ...s.costsByCategory].map((c) => toNumber(c.amount.negated())), backgroundColor: pal[1] }],
          },
          options: { indexAxis: 'y', plugins: { legend: { display: false } } },
        }),
        table([
          { label: 'Category', value: (c: { category: string; amount: Money }) => c.category },
          { label: 'YTD', numeric: true, value: (c) => moneyCell(c.amount, d) },
          { label: '% of costs', numeric: true, value: (c) => fmtPct(ratio(c.amount, s.totalCosts)) },
          { label: 'Monthly average', numeric: true, value: (c) => moneyCell(perMonth(c.amount, months), d) },
        ], [{ category: 'Direct Costs', amount: s.directCosts }, ...s.costsByCategory]))),
    sourceLine(pack.sourceName, pack.importedAt));
}
