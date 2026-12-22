import { Dec, isDecimalText, Money } from '../../domain/money';
import { fmtPct, fmtQty } from '../../reporting/format';
import { monthLabel, nextQuarterLabel, tracker } from '../../reporting/management';
import { app } from '../app';
import { card, chart, emptyState, lineColors, moneyCell, note, page, palette, sourceLine } from '../components';
import { h, toast } from '../dom';
import { saveBar } from './outlook';

function parse(raw: string): string | null | 'bad' {
  const t = raw.replace(/,/g, '').replace(/^\((.*)\)$/, '-$1').trim();
  if (!t) return null;
  return isDecimalText(t) ? Money.of(t).round().toString() : 'bad';
}

export function monthlyScreen(rerender: () => void): HTMLElement {
  const pack = app.state.pack;
  if (!pack) return page('Monthly tracker', null, emptyState('No tracker loaded', 'Import the YTD / projections workbook.', { label: 'Load spreadsheets', href: '#/data' }));
  if (!pack.months.length) return page('Monthly tracker', null, note('The workbook had no Monthly Actuals sheet.', 'warn'));
  const d = app.state.settings.tableDecimals;
  const t = tracker(pack);
  const dirty = () => { app.dirty = true; rerender(); };

  const cellInput = (value: string | null, label: string, set: (v: string | null) => void) =>
    h('input', {
      class: 'num-input', inputmode: 'decimal', value: value ?? '', placeholder: '–', 'aria-label': label,
      onchange: (e: Event) => {
        const v = parse((e.target as HTMLInputElement).value);
        if (v === 'bad') { toast('Please type a number. Costs are negative, e.g. -1200', 'error'); rerender(); return; }
        set(v);
        dirty();
      },
    });

  const head = h('tr', null,
    h('th', null, 'S$'),
    pack.months.map((m) => h('th', { class: 'num' }, monthLabel(m.month), h('div', null,
      h('select', {
        class: `status status-${m.status.toLowerCase()}`, 'aria-label': `${monthLabel(m.month)} status`,
        onchange: (e: Event) => { m.status = (e.target as HTMLSelectElement).value as 'Open' | 'Closed'; dirty(); },
      }, h('option', { value: 'Open', selected: m.status === 'Open' }, 'Open'), h('option', { value: 'Closed', selected: m.status === 'Closed' }, 'Closed'))))),
    h('th', { class: 'num' }, 'Quarter actual'), h('th', { class: 'num' }, 'Projection'), h('th', { class: 'num' }, 'Difference'), h('th', { class: 'num' }, '% of projection'));

  const lineRow = (tl: (typeof t.lines)[number]) => h('tr', null,
    h('td', null, tl.line.label),
    pack.months.map((m) => h('td', { class: 'num' }, cellInput(m.values[tl.line.id] ?? null, `${tl.line.label}, ${monthLabel(m.month)}`, (v) => { m.values[tl.line.id] = v; }))),
    h('td', { class: 'num strong' }, moneyCell(tl.quarterActual, d)),
    h('td', { class: 'num' }, moneyCell(tl.projection, d)),
    h('td', { class: 'num' }, moneyCell(tl.difference, d)),
    h('td', { class: 'num' }, fmtPct(tl.share, 0)));

  const totalRow = (label: string, tot: typeof t.revenue, cls = 'row-subtotal') => h('tr', { class: cls },
    h('td', null, label),
    tot.byMonth.map((x) => h('td', { class: 'num' }, moneyCell(x, d))),
    h('td', { class: 'num strong' }, moneyCell(tot.actual, d)),
    h('td', { class: 'num' }, moneyCell(tot.projection, d)),
    h('td', { class: 'num' }, moneyCell(tot.actual.minus(tot.projection), d)),
    h('td', { class: 'num' }, fmtPct(tot.projection.isZero() ? null : tot.actual.amount.dividedBy(tot.projection.amount), 0)));

  const kpiRow = (k: (typeof pack.kpis)[number]) => h('tr', null,
    h('td', null, k.label),
    pack.months.map((m) => h('td', { class: 'num' }, h('input', {
      class: 'num-input', value: m.kpis[k.id] ?? '', placeholder: '–', 'aria-label': `${k.label}, ${monthLabel(m.month)}`,
      onchange: (e: Event) => { const v = (e.target as HTMLInputElement).value.replace(/,/g, '').trim(); if (v && !isDecimalText(v)) { toast('Numbers only', 'error'); rerender(); return; } m.kpis[k.id] = v || null; dirty(); },
    }))),
    h('td', { class: 'num' }, k.kind === 'flow'
      ? fmtQty(pack.months.reduce((s, m) => s.plus(new Dec(m.kpis[k.id] ?? '0')), new Dec(0)))
      : fmtQty(pack.months.filter((m) => m.kpis[k.id]).at(-1)?.kpis[k.id] ?? null)),
    h('td', { class: 'num' }, fmtQty(k.target)),
    h('td', { colspan: 2 }, h('span', { class: 'muted' }, k.kind === 'flow' ? 'sum of months' : 'latest month')));

  // Cumulative revenue: actual (closed months only) vs an even spread of the projection.
  const labels = ['Start', ...pack.months.map((m) => monthLabel(m.month).slice(0, 3))];
  let run = Money.zero();
  const actualCum: (number | null)[] = [0];
  t.months.forEach((m, i) => {
    run = run.plus(t.revenue.byMonth[i]!);
    actualCum.push(m.status === 'Closed' ? run.amount.toNumber() : null);
  });
  const projCum = labels.map((_, i) => t.revenue.projection.times(String(i)).dividedBy(String(pack.months.length)).amount.toNumber());

  return page(`Monthly tracker · ${nextQuarterLabel(pack)}`, `${t.closedCount} of ${pack.months.length} months closed`,
    saveBar(rerender, 'monthly actuals'),
    card(null,
      note('Type each month’s figures (costs as negative numbers), then mark the month Closed when final. Only closed months count in the chart.'),
      h('div', { class: 'table-wrap' }, h('table', { class: 'edit-table' },
        h('thead', null, head),
        h('tbody', null,
          h('tr', { class: 'row-heading' }, h('td', { colspan: pack.months.length + 5 }, 'Revenue')),
          t.lines.filter((x) => x.line.kind === 'revenue').map(lineRow),
          totalRow('Total revenue', t.revenue),
          h('tr', { class: 'row-heading' }, h('td', { colspan: pack.months.length + 5 }, 'Costs')),
          t.lines.filter((x) => x.line.kind === 'cost').map(lineRow),
          totalRow('Total costs', t.costs),
          totalRow('Profit / (loss) before tax', t.result, 'row-total'),
          h('tr', { class: 'row-heading' }, h('td', { colspan: pack.months.length + 5 }, 'Cash and KPIs')),
          h('tr', null,
            h('td', null, 'Cash balance (month end)'),
            pack.months.map((m) => h('td', { class: 'num' }, cellInput(m.cash, `Cash, ${monthLabel(m.month)}`, (v) => { m.cash = v; }))),
            h('td', { colspan: 4 }, h('span', { class: 'muted' }, 'latest month'))),
          pack.kpis.filter((k) => !k.derived).map(kpiRow))))),
    card('Cumulative revenue: actual vs projection',
      chart({
        type: 'line',
        data: {
          labels,
          datasets: [
            { label: 'Actual (closed months)', data: actualCum, borderColor: lineColors()[0], backgroundColor: palette()[0], spanGaps: false },
            { label: 'Projection, spread evenly', data: projCum, borderColor: lineColors()[1], backgroundColor: palette()[1], borderDash: [6, 4] },
          ],
        },
      })),
    sourceLine(pack.sourceName, pack.importedAt));
}
