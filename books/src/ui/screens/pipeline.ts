import { isDecimalText, Money } from '../../domain/money';
import { fmtK, fmtNum, fmtQty } from '../../reporting/format';
import { pipelineSummary } from '../../reporting/management';
import { app } from '../app';
import { card, emptyState, kpi, note, page, sourceLine, table } from '../components';
import { h, toast } from '../dom';
import { saveBar } from './outlook';

export function pipelineScreen(rerender: () => void): HTMLElement {
  const pack = app.state.pack;
  if (!pack) return page('Pipeline', null, emptyState('No pipeline loaded', 'Import the YTD / projections workbook.', { label: 'Load spreadsheets', href: '#/data' }));
  const pipe = pack.pipeline;
  const sum = pipelineSummary(pack);
  const dirty = () => { app.dirty = true; rerender(); };

  const textInput = (value: string, label: string, set: (v: string) => void) =>
    h('input', { value, 'aria-label': label, onchange: (e: Event) => { set((e.target as HTMLInputElement).value.trim()); dirty(); } });
  const numInput = (value: string | null, label: string, set: (v: string | null) => void, money: boolean) =>
    h('input', {
      class: 'num-input', value: value ?? '', placeholder: '–', 'aria-label': label,
      onchange: (e: Event) => {
        const raw = (e.target as HTMLInputElement).value.replace(/,/g, '').trim();
        if (raw && !isDecimalText(raw)) { toast('Numbers only', 'error'); rerender(); return; }
        set(raw ? (money ? Money.of(raw).round().toString() : raw) : null);
        dirty();
      },
    });

  return page('Sales pipeline', 'Deals by stage. Only the stages ticked as committed count in "Signed & ordered".',
    saveBar(rerender, 'pipeline'),
    h('div', { class: 'kpis' },
      kpi('Signed & ordered', fmtK(sum.committed.value), `${sum.committed.deals} deals · ${fmtQty(sum.committed.units)} units`),
      kpi('Total pipeline', fmtK(sum.total.value), `${sum.total.deals} deals`)),
    card('By stage',
      table([
        { label: 'Stage', value: (s: (typeof sum.stages)[number]) => s.stage },
        {
          label: 'Committed?', value: (s) => h('input', {
            type: 'checkbox', checked: s.committed, 'aria-label': `${s.stage} counts as committed`,
            onchange: (e: Event) => {
              const on = (e.target as HTMLInputElement).checked;
              pipe.committedStages = on ? [...pipe.committedStages, s.stage] : pipe.committedStages.filter((x) => x !== s.stage);
              dirty();
            },
          }),
        },
        { label: 'Deals', numeric: true, value: (s) => String(s.deals) },
        { label: 'Units', numeric: true, value: (s) => fmtQty(s.units) },
        { label: 'Value (S$)', numeric: true, value: (s) => fmtNum(s.value) },
      ], sum.stages),
      note('Value is the minimum contract value as typed for each deal. It is not revenue until it is invoiced.')),
    card('Deals',
      h('div', { class: 'table-wrap' }, h('table', { class: 'edit-table' },
        h('thead', null, h('tr', null, ['Market', 'Deal / partner', 'Stage', 'Units', 'Value (S$)', 'Timing', 'Notes', ''].map((x, i) => h('th', { class: i === 3 || i === 4 ? 'num' : '' }, x)))),
        h('tbody', null, pipe.deals.map((deal, i) => h('tr', null,
          h('td', null, textInput(deal.market, 'Market', (v) => { deal.market = v; })),
          h('td', null, textInput(deal.deal, 'Deal', (v) => { deal.deal = v; })),
          h('td', null, h('select', { 'aria-label': 'Stage', onchange: (e: Event) => { deal.stage = (e.target as HTMLSelectElement).value; dirty(); } },
            pipe.stages.map((s) => h('option', { value: s, selected: deal.stage === s }, s)))),
          h('td', { class: 'num' }, numInput(deal.units, 'Units', (v) => { deal.units = v; }, false)),
          h('td', { class: 'num' }, numInput(deal.value, 'Value', (v) => { deal.value = v; }, true)),
          h('td', null, textInput(deal.timing, 'Timing', (v) => { deal.timing = v; })),
          h('td', null, textInput(deal.notes, 'Notes', (v) => { deal.notes = v; })),
          h('td', null, h('button', { class: 'button small ghost', 'aria-label': `Remove ${deal.market}`, onclick: () => { pipe.deals.splice(i, 1); dirty(); } }, '✕'))))))),
      h('button', {
        class: 'button',
        onclick: () => {
          pipe.deals.push({ id: globalThis.crypto.randomUUID(), market: '', deal: '', stage: pipe.stages.at(-1) ?? 'Enquiry', units: null, value: null, timing: '', notes: '' });
          dirty();
        },
      }, '+ Add a deal')),
    sourceLine(pack.sourceName, pack.importedAt));
}
