import { Dec, isDecimalText, Money } from '../../domain/money';
import type { PackLine, RevenueType } from '../../domain/datasets';
import { fmtK, fmtNum, fmtPct } from '../../reporting/format';
import { DIRECT_COSTS, nextQuarterLabel, outlook, pipelineSummary, ytdLabel } from '../../reporting/management';
import { app, persist } from '../app';
import { card, emptyState, kpi, moneyCell, note, page, sourceLine } from '../components';
import { h, toast } from '../dom';

const REVENUE_TYPES: RevenueType[] = ['Commercial', 'Grant', 'Other'];

function markDirty(rerender: () => void): void {
  app.dirty = true;
  rerender();
}

/** Reads a typed amount: plain digits, optional minus and decimals. Commas are ignored. */
function parseAmount(raw: string): string | null {
  const t = raw.replace(/,/g, '').replace(/^\((.*)\)$/, '-$1').trim();
  return isDecimalText(t) ? Money.of(t).round().toString() : null;
}

export function saveBar(rerender: () => void, what: string): HTMLElement {
  const pack = app.state.pack!;
  return h('div', { class: `save-bar ${app.dirty ? 'visible' : ''}` },
    h('span', null, app.dirty ? 'You have unsaved changes.' : 'All changes saved.'),
    h('button', {
      class: 'button primary', disabled: !app.dirty,
      onclick: async () => {
        const label = window.prompt('A short note for this version (optional):', '') ?? '';
        await persist({ kind: 'edit', summary: `Saved ${what}${label ? `: ${label}` : ''}`, packSnapshot: pack });
        toast('Saved. Earlier versions stay in Data → History.');
        rerender();
      },
    }, 'Save version'),
    h('button', {
      class: 'button', disabled: !app.dirty,
      onclick: async () => {
        const { loadState } = await import('../../store/db');
        app.state = await loadState();
        app.dirty = false;
        rerender();
      },
    }, 'Discard changes'),
    h('button', {
      class: 'button ghost',
      onclick: () => {
        if (!app.state.packImported) return;
        if (!window.confirm('Go back to the figures exactly as imported? You can still discard before saving.')) return;
        app.state.pack = structuredClone(app.state.packImported);
        markDirty(rerender);
      },
    }, 'Back to imported figures'));
}

function ruleControls(line: PackLine, rerender: () => void): HTMLElement[] {
  const pack = app.state.pack!;
  const bases = pack.lines.filter((l) => l.kind === 'revenue' && l.id !== line.id);
  const select = h('select', {
    'aria-label': `How ${line.label} is projected`,
    onchange: (e: Event) => {
      const v = (e.target as HTMLSelectElement).value;
      if (v === 'fixed') {
        const current = outlook(pack).lines.find((x) => x.line.id === line.id)!.projected;
        line.projection = { mode: 'fixed', amount: current.toString() };
      } else {
        line.projection = { mode: 'percentOf', baseLineId: v, rate: line.projection.mode === 'percentOf' ? line.projection.rate : '0' };
      }
      markDirty(rerender);
    },
  },
    h('option', { value: 'fixed', selected: line.projection.mode === 'fixed' }, 'Fixed amount'),
    bases.map((b) => h('option', { value: b.id, selected: line.projection.mode === 'percentOf' && line.projection.baseLineId === b.id }, `% of ${b.label}`)));

  const input = line.projection.mode === 'fixed'
    ? h('input', {
        class: 'num-input', inputmode: 'decimal', value: line.projection.amount, 'aria-label': `${line.label} projected amount`,
        onchange: (e: Event) => {
          const v = parseAmount((e.target as HTMLInputElement).value);
          if (v === null) { toast('Please type a number, e.g. -2500 or 2500.50', 'error'); rerender(); return; }
          line.projection = { mode: 'fixed', amount: v };
          markDirty(rerender);
        },
      })
    : h('span', { class: 'rate' },
        h('input', {
          class: 'num-input small', inputmode: 'decimal', value: new Dec(line.projection.rate).times(100).toString(), 'aria-label': `${line.label} rate in percent`,
          onchange: (e: Event) => {
            const raw = (e.target as HTMLInputElement).value.replace('%', '').trim();
            if (!isDecimalText(raw)) { toast('Please type a percentage, e.g. 62', 'error'); rerender(); return; }
            if (line.projection.mode === 'percentOf') line.projection = { ...line.projection, rate: new Dec(raw).dividedBy(100).toString() };
            markDirty(rerender);
          },
        }), '%');
  return [select, input];
}

export function outlookScreen(rerender: () => void): HTMLElement {
  const pack = app.state.pack;
  if (!pack) return page('Outlook', null, emptyState('No projections loaded', 'Import the YTD / projections workbook.', { label: 'Load spreadsheets', href: '#/data' }));
  const d = app.state.settings.tableDecimals;
  let o;
  try {
    o = outlook(pack);
  } catch (e) {
    return page('Outlook', null, note((e as Error).message, 'warn'));
  }
  const categories = [...new Set(pack.lines.filter((l) => l.kind === 'cost').map((l) => l.costCategory ?? 'Uncategorised'))];
  if (!categories.includes(DIRECT_COSTS)) categories.unshift(DIRECT_COSTS);
  const q = nextQuarterLabel(pack);

  const rows = o.lines.map((ol) => {
    const l = ol.line;
    const classify = l.kind === 'revenue'
      ? h('select', { 'aria-label': `${l.label} revenue type`, onchange: (e: Event) => { l.revenueType = (e.target as HTMLSelectElement).value as RevenueType; markDirty(rerender); } },
          REVENUE_TYPES.map((t) => h('option', { value: t, selected: l.revenueType === t }, t)))
      : h('select', { 'aria-label': `${l.label} cost category`, onchange: (e: Event) => { l.costCategory = (e.target as HTMLSelectElement).value; markDirty(rerender); } },
          categories.map((c) => h('option', { value: c, selected: l.costCategory === c }, c)));
    const oneOff = l.kind === 'cost'
      ? h('input', { type: 'checkbox', checked: l.oneOff, 'aria-label': `${l.label} is a one-off cost`, onchange: (e: Event) => { l.oneOff = (e.target as HTMLInputElement).checked; markDirty(rerender); } })
      : '';
    const [ruleSelect, ruleInput] = ruleControls(l, rerender);
    return h('tr', { class: l.kind === 'cost' ? 'row-cost' : '' },
      h('td', null, l.label),
      h('td', null, classify),
      h('td', { class: 'center' }, oneOff),
      h('td', null, ruleSelect),
      h('td', { class: 'num' }, ruleInput),
      h('td', { class: 'num' }, moneyCell(ol.ytdAvgPerQuarter, d)),
      h('td', { class: 'num strong' }, moneyCell(ol.projected, d)),
      h('td', { class: 'num' }, moneyCell(ol.change, d)),
      h('td', { class: 'num' }, fmtPct(ol.changePct, 0)));
  });

  const committed = pipelineSummary(pack).committed;
  const kpiRows = pack.kpis.map((k) => k.derived ? h('tr', null,
    h('td', null, k.label),
    h('td', { class: 'num' }, fmtNum(committed.value)),
    h('td', { class: 'num muted' }, '–'),
    h('td', null, k.unit),
    h('td', { class: 'muted' }, 'Worked out from the Pipeline screen')) : h('tr', null,
    h('td', null, k.label),
    h('td', { class: 'num' }, h('input', {
      class: 'num-input small', value: k.ytdActual ?? '', placeholder: '–', 'aria-label': `${k.label} actual`,
      onchange: (e: Event) => { const v = (e.target as HTMLInputElement).value.replace(/,/g, '').trim(); if (v && !isDecimalText(v)) { toast('Numbers only', 'error'); rerender(); return; } k.ytdActual = v || null; markDirty(rerender); },
    })),
    h('td', { class: 'num' }, h('input', {
      class: 'num-input small', value: k.target ?? '', placeholder: '–', 'aria-label': `${k.label} target`,
      onchange: (e: Event) => { const v = (e.target as HTMLInputElement).value.replace(/,/g, '').trim(); if (v && !isDecimalText(v)) { toast('Numbers only', 'error'); rerender(); return; } k.target = v || null; markDirty(rerender); },
    })),
    h('td', null, k.unit),
    h('td', null, h('select', { onchange: (e: Event) => { k.kind = (e.target as HTMLSelectElement).value as 'flow' | 'stock'; markDirty(rerender); } },
      h('option', { value: 'flow', selected: k.kind === 'flow' }, 'Adds up over months'),
      h('option', { value: 'stock', selected: k.kind === 'stock' }, 'Level at a date')))));

  return page(`Outlook · ${q}`, `Your assumptions, live. Change anything below and every figure updates; nothing is saved until you click Save version.`,
    saveBar(rerender, `${q} assumptions`),
    h('div', { class: 'kpis' },
      kpi('Projected revenue', fmtK(o.projected.totalRevenue), `vs ${fmtK(o.ytdAvg.totalRevenue)} average quarter so far`),
      kpi('Revenue growth', fmtPct(o.revenueGrowth, 0), 'vs YTD average per quarter'),
      kpi('Commercial share', fmtPct(o.projected.commercialShare, 0), `${fmtPct(o.ytdAvg.commercialShare, 0)} so far`),
      kpi('Gross margin', fmtPct(o.projected.grossMargin), `${fmtPct(o.ytdAvg.grossMargin)} so far`),
      kpi('Projected profit / (loss)', fmtK(o.projected.result), `${fmtPct(o.projected.resultMargin, 0)} margin`, o.projected.result.isNegative() ? 'bad' : 'good')),
    card('Assumptions by line',
      note(`"YTD average" = ${ytdLabel(pack)} ÷ ${pack.ytdMonths} months × ${pack.monthsInQuarter}. A cost set as "% of" a sales line is that share of sales, as a cost.`),
      h('div', { class: 'table-wrap' }, h('table', { class: 'edit-table' },
        h('thead', null, h('tr', null,
          ['Line', 'Type / category', 'One-off', 'Projected as', 'Amount or %', 'YTD avg / quarter', `${q} projection`, 'Change', 'Change %']
            .map((t, i) => h('th', { class: i >= 4 ? 'num' : i === 2 ? 'center' : '' }, t)))),
        h('tbody', null, rows),
        h('tfoot', null,
          h('tr', null, h('td', { colspan: 5 }, 'Total revenue'), h('td', { class: 'num' }, fmtNum(o.ytdAvg.totalRevenue, d)), h('td', { class: 'num strong' }, fmtNum(o.projected.totalRevenue, d)), h('td', { colspan: 2 })),
          h('tr', null, h('td', { colspan: 5 }, 'Total costs'), h('td', { class: 'num' }, fmtNum(o.ytdAvg.totalCosts, d)), h('td', { class: 'num strong' }, fmtNum(o.projected.totalCosts, d)), h('td', { colspan: 2 })),
          h('tr', { class: 'row-total' }, h('td', { colspan: 5 }, 'Profit / (loss) before tax'), h('td', { class: 'num' }, moneyCell(o.ytdAvg.result, d)), h('td', { class: 'num strong' }, moneyCell(o.projected.result, d)), h('td', { colspan: 2 })))))),
    h('div', null,
      card('KPIs and targets',
        h('div', { class: 'table-wrap' }, h('table', { class: 'edit-table' },
          h('thead', null, h('tr', null, h('th', null, 'KPI'), h('th', { class: 'num' }, `Actual (end of ${ytdLabel(pack)})`), h('th', { class: 'num' }, `${q} target`), h('th', null, 'Unit'), h('th', null, 'Kind'))),
          h('tbody', null, kpiRows)))),
      card('Cash',
        h('label', { class: 'stack' }, `Cash balance at the end of ${ytdLabel(pack)} (S$)`,
          h('input', {
            class: 'num-input', value: pack.cashEndOfYtd ?? '', placeholder: 'not entered',
            onchange: (e: Event) => { const raw = (e.target as HTMLInputElement).value; const v = raw.trim() ? parseAmount(raw) : null; if (raw.trim() && v === null) { toast('Please type an amount', 'error'); rerender(); return; } pack.cashEndOfYtd = v; markDirty(rerender); },
          })),
        note('Runway divides this by the average monthly loss of the same period. Without it, the latest month-end cash is used, which mixes two periods.'),
        pack.cashEndOfYtd ? h('p', null, 'Runway uses ', h('strong', null, fmtK(Money.of(pack.cashEndOfYtd))), '.') : null,
        h('p', { class: 'muted' }, `Undrawn funding / grants receivable: ${pack.undrawnFunding ? fmtK(Money.of(pack.undrawnFunding)) : 'not entered'}`))),
    sourceLine(pack.sourceName, pack.importedAt));
}
