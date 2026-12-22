import { Dec } from '../../domain/money';
import { mainPeriods } from '../../reporting/historical';
import { monthLabel, nextQuarterLabel, ytdLabel } from '../../reporting/management';
import { buildMetrics, searchMetrics, type Basis, type Metric, type MetricPoint } from '../../reporting/metrics';
import { saveCustomViews, type CustomView } from '../../store/db';
import { app } from '../app';
import { card, chart, emptyState, note, page } from '../components';
import { clear, h, toast } from '../dom';
import { BASIS_COLOUR, fmtMetric } from './metric';

/**
 * "My statements": pick any figures and see them side by side, period by period,
 * with a small chart for each. Several statements can be kept; they are saved in
 * this browser with the rest of the books and can go into the PDF report.
 */

interface Template { name: string; blurb: string; ids: (all: Metric[]) => string[] }

const TEMPLATES: Template[] = [
  { name: 'Investor summary', blurb: 'The four figures investors ask for first.', ids: () => ['revenue', 'gross-margin', 'ebitda', 'fcf'] },
  { name: 'Profitability', blurb: 'From sales down to the bottom line.', ids: () => ['revenue', 'gross-profit', 'gross-margin', 'ebitda', 'profit'] },
  { name: 'Cash', blurb: 'How much cash there is and how fast it goes.', ids: () => ['cash', 'burn', 'runway', 'operating-cash-flow', 'fcf'] },
  { name: 'Costs', blurb: 'Where the money goes, by category.', ids: (all) => ['total-costs', ...all.filter((m) => m.group === 'Cost categories').map((m) => m.id)] },
];

let currentId: string | null = null;
/** Showing the ready-made statements to start a new one. */
let creating = false;
const newId = () => `v${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function save(): Promise<void> {
  await saveCustomViews(app.state.customViews);
}

// ---------- columns: one per period, in time order ----------

interface Column { key: string; rank: number; basis: Basis; months: number | null }

const columnKey = (p: MetricPoint) => p.period.replace(/^End of /, '');

function periodRanks(): Map<string, number> {
  const ranks = new Map<string, number>();
  const set = app.state.historical;
  const pack = app.state.pack;
  if (set) mainPeriods(set).forEach((p, i) => ranks.set(p.label, i));
  if (pack) {
    ranks.set(ytdLabel(pack), 100);
    pack.months.forEach((m, i) => { ranks.set(monthLabel(m.month), 200 + i); ranks.set(`${monthLabel(m.month)} (open)`, 200 + i); });
    ranks.set(nextQuarterLabel(pack), 300);
    ranks.set(`${nextQuarterLabel(pack)} target`, 400);
  }
  return ranks;
}

function visible(view: CustomView, p: MetricPoint): boolean {
  if (!view.showMonths && p.page === 'Monthly') return false;
  if (!view.showProjection && (p.basis === 'Projection' || p.basis === 'Target')) return false;
  return true;
}

function columnsFor(view: CustomView, metrics: Metric[]): Column[] {
  const ranks = periodRanks();
  const cols = new Map<string, Column>();
  for (const m of metrics) {
    for (const p of m.points.filter((x) => visible(view, x))) {
      const key = columnKey(p);
      if (!cols.has(key)) cols.set(key, { key, rank: ranks.get(key) ?? 500, basis: p.basis, months: m.flow ? p.months : null });
      else if (m.flow && p.months && !cols.get(key)!.months) cols.get(key)!.months = p.months;
    }
  }
  return [...cols.values()].sort((a, b) => a.rank - b.rank);
}

function valueAt(view: CustomView, m: Metric, key: string): Dec | null {
  const p = m.points.find((x) => columnKey(x) === key && visible(view, x));
  if (!p) return null;
  return view.perMonth && m.flow && p.months ? p.value.dividedBy(p.months).toDecimalPlaces(2) : p.value;
}

// ---------- the statement: a table and a small chart per figure ----------

/** The table and charts of one statement. Used on the page and in the PDF report. */
export function customStatementBody(view: CustomView, all: Metric[], controls?: { move: (i: number, by: number) => void; remove: (i: number) => void }): HTMLElement[] {
  const chosen = view.metricIds.map((id) => all.find((m) => m.id === id) ?? null);
  const present = chosen.filter((m): m is Metric => m !== null);
  const cols = columnsFor(view, present);
  let dashes = false;

  const table = h('div', { class: 'table-wrap' }, h('table', { class: 'statement custom-table' },
    h('thead', null, h('tr', null,
      h('th', null, view.perMonth ? 'Per month where it adds up' : 'Figure'),
      cols.map((c) => h('th', { class: 'num' }, c.key, h('div', { class: 'th-sub' }, c.basis === 'Filed accounts' ? 'Filed' : c.basis, c.months && c.months !== 1 ? ` · ${c.months} months` : ''))),
      controls ? h('th', { 'aria-label': 'Move or remove' }) : null)),
    h('tbody', null, chosen.map((m, i) => {
      if (!m) {
        return h('tr', null, h('td', { colspan: cols.length + 1 }, h('span', { class: 'muted' }, `“${view.metricIds[i]}” is not in your numbers any more.`)),
          controls ? h('td', { class: 'row-tools' }, h('button', { class: 'button small ghost', 'aria-label': 'Remove', onclick: () => controls.remove(i) }, '✕')) : null);
      }
      return h('tr', null,
        h('td', null, h('a', { class: 'figure-link', href: `#/metric/${encodeURIComponent(m.id)}`, title: 'What this figure means' }, m.name)),
        cols.map((c) => {
          const v = valueAt(view, m, c.key);
          if (!v) dashes = true;
          return h('td', { class: `num ${v?.isNegative() ? 'neg' : ''}` }, fmtMetric(m.unit, v));
        }),
        controls ? h('td', { class: 'row-tools' },
          h('button', { class: 'button small ghost', 'aria-label': `Move ${m.name} up`, disabled: i === 0, onclick: () => controls.move(i, -1) }, '↑'),
          h('button', { class: 'button small ghost', 'aria-label': `Move ${m.name} down`, disabled: i === chosen.length - 1, onclick: () => controls.move(i, 1) }, '↓'),
          h('button', { class: 'button small ghost', 'aria-label': `Remove ${m.name}`, onclick: () => controls.remove(i) }, '✕')) : null);
    }))));

  const notes: HTMLElement[] = [];
  if (dashes) notes.push(note('A dash means the figure does not exist for that period. Free cash flow and operating cash flow, for example, only come from the filed cash flow statements.'));
  if (view.perMonth && present.some((m) => m.flow)) notes.push(note('Amounts that add up over time (revenue, costs, EBITDA…) are shown as an average per month, so periods of different lengths can be compared. Levels such as cash and ratios such as margins are shown as they are.'));

  const charts = present.length ? h('div', { class: 'mini-charts' }, present.map((m) => {
    const pts = cols.map((c) => ({ c, v: valueAt(view, m, c.key) }));
    const scale = m.unit === 'percent' ? 100 : 1;
    return h('div', { class: 'card mini-chart' },
      h('h3', null, m.name),
      chart({
        type: 'bar',
        data: {
          // Short labels on two lines so neighbouring periods never overlap in a small chart.
          labels: pts.map((x) => (x.c.key.length > 7 ? x.c.key.split(' ') : x.c.key)),
          datasets: [{ label: m.name, data: pts.map((x) => x.v?.times(scale).toNumber() ?? null), backgroundColor: pts.map((x) => getComputedStyle(document.documentElement).getPropertyValue(BASIS_COLOUR[x.c.basis]).trim()) }],
        },
        options: {
          plugins: { legend: { display: false } },
          ...(m.unit === 'percent' ? { scales: { y: { ticks: { callback: (v: number | string) => `${v}%` } } } } : {}),
        },
      }, 190));
  })) : null;

  return [card(null, table, ...notes), charts].filter((x): x is HTMLElement => x !== null);
}

// ---------- the page ----------

function create(name: string, ids: string[], all: Metric[]): void {
  const known = ids.filter((id) => all.some((m) => m.id === id));
  const missing = ids.filter((id) => !known.includes(id));
  const view: CustomView = { id: newId(), name, metricIds: known, perMonth: true, showMonths: false, showProjection: true };
  app.state.customViews.push(view);
  currentId = view.id;
  creating = false;
  if (missing.length) toast(`${missing.length} figure${missing.length > 1 ? 's are' : ' is'} not in your numbers yet and ${missing.length > 1 ? 'were' : 'was'} left out.`);
}

function templateCards(all: Metric[], rerender: () => void): HTMLElement {
  return h('div', { class: 'template-grid' },
    TEMPLATES.map((t) => {
      const ids = t.ids(all);
      return h('div', { class: 'card template' },
        h('h3', null, t.name),
        h('p', { class: 'muted' }, t.blurb),
        h('div', { class: 'chips' }, ids.map((id) => {
          const m = all.find((x) => x.id === id);
          return h('span', { class: `chip ${m ? '' : 'chip-missing'}`, title: m ? undefined : 'Not in your numbers yet' }, m?.name ?? id);
        })),
        h('button', { class: 'button primary', onclick: async () => { create(t.name, ids, all); await save(); rerender(); } }, `Use ${t.name}`));
    }),
    h('div', { class: 'card template template-blank' },
      h('h3', null, 'Start from scratch'),
      h('p', { class: 'muted' }, 'An empty statement: add any figure you like.'),
      h('button', { class: 'button', onclick: async () => { create(`My statement ${app.state.customViews.length + 1}`, [], all); await save(); rerender(); } }, 'Start empty')));
}

export function customScreen(rerender: () => void): HTMLElement {
  if (!app.state.historical && !app.state.pack) {
    return page('My statements', null, emptyState('No numbers yet', 'Load your spreadsheets first; then you can build statements from any figure.', { label: 'Load spreadsheets', href: '#/data' }));
  }
  const all = buildMetrics(app.state.historical, app.state.pack);
  const views = app.state.customViews;
  const view = views.find((v) => v.id === currentId) ?? views[0] ?? null;
  const showTemplates = !view || creating;

  // Statement tabs and "new".
  const tabs = views.length ? h('div', { class: 'toolbar' }, h('div', { class: 'tabs', role: 'tablist' },
    views.map((v) => h('button', {
      role: 'tab', class: `tab ${!showTemplates && v.id === view?.id ? 'active' : ''}`, 'aria-selected': String(!showTemplates && v.id === view?.id),
      onclick: () => { currentId = v.id; creating = false; rerender(); },
    }, v.name)),
    h('button', { role: 'tab', class: `tab tab-new ${showTemplates ? 'active' : ''}`, onclick: () => { creating = true; rerender(); } }, '+ New statement'))) : null;

  if (showTemplates) {
    return page('My statements', null,
      tabs,
      h('p', { class: 'lead' }, 'Put the figures you care about side by side, period by period. Start from a ready-made statement or an empty one; you can add, move and remove figures at any time.'),
      templateCards(all, rerender));
  }
  currentId = view.id;
  const update = async (change: () => void) => { change(); await save(); rerender(); };

  // Add a figure: type, then click a result or press Enter.
  const results = h('div', { class: 'add-results', 'aria-live': 'polite' });
  let found: Metric[] = [];
  const addInput = h('input', {
    type: 'search', class: 'add-input', autocomplete: 'off', placeholder: 'Add a figure: revenue, EBITDA, salary, cash…', 'aria-label': 'Add a figure',
    oninput: (e: Event) => {
      const q = (e.target as HTMLInputElement).value.trim();
      found = q ? searchMetrics(all, q, 8).filter((m) => !view.metricIds.includes(m.id)) : [];
      clear(results);
      if (q && !found.length) results.append(h('span', { class: 'muted' }, 'No figure matches, or it is already in the statement.'));
      results.append(...found.map((m) => h('button', { class: 'chip chip-add', onclick: () => void update(() => view.metricIds.push(m.id)) },
        '+ ', m.name, h('span', { class: 'chip-group' }, m.group))));
    },
    onkeydown: (e: Event) => { if ((e as KeyboardEvent).key === 'Enter' && found[0]) { e.preventDefault(); void update(() => view.metricIds.push(found[0]!.id)); } },
  });

  const flows = view.metricIds.some((id) => all.find((m) => m.id === id)?.flow);
  const settings = h('div', { class: 'custom-settings' },
    flows ? h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'How amounts are shown' },
      ([[true, 'Per month'], [false, 'Totals']] as const).map(([pm, label]) =>
        h('button', { role: 'tab', class: `tab ${view.perMonth === pm ? 'active' : ''}`, 'aria-selected': String(view.perMonth === pm), onclick: () => void update(() => { view.perMonth = pm; }) }, label))) : null,
    h('label', { class: 'toggle' }, h('input', { type: 'checkbox', checked: view.showProjection, onchange: (e: Event) => void update(() => { view.showProjection = (e.target as HTMLInputElement).checked; }) }), ' Projection and targets'),
    h('label', { class: 'toggle' }, h('input', { type: 'checkbox', checked: view.showMonths, onchange: (e: Event) => void update(() => { view.showMonths = (e.target as HTMLInputElement).checked; }) }), ' Each month'));

  const builder = h('div', { class: 'card builder' },
    h('div', { class: 'builder-head' },
      h('label', { class: 'stack view-name' }, 'Statement name',
        h('input', { value: view.name, maxlength: 60, onchange: (e: Event) => void update(() => { view.name = (e.target as HTMLInputElement).value.trim() || view.name; }) })),
      h('button', {
        class: 'button small danger', onclick: () => {
          if (!window.confirm(`Delete the statement “${view.name}”? The figures themselves are not touched.`)) return;
          void update(() => { app.state.customViews = views.filter((v) => v.id !== view.id); currentId = null; });
        },
      }, 'Delete this statement')),
    h('div', { class: 'add-box' }, h('span', { class: 'search-icon', 'aria-hidden': 'true' }, '➕'), addInput),
    results,
    settings);

  const body = view.metricIds.length
    ? customStatementBody(view, all, {
      move: (i, by) => void update(() => { const ids = view.metricIds; [ids[i], ids[i + by]] = [ids[i + by]!, ids[i]!]; }),
      remove: (i) => void update(() => { view.metricIds.splice(i, 1); }),
    })
    : [note('This statement is empty. Add a figure with the box above.')];

  return page('My statements',
    h('a', { class: 'button small', href: '#/report' }, '📄 Put in the PDF'),
    tabs,
    builder,
    ...body);
}
