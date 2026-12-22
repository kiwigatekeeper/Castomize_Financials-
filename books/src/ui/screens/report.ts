import logoUrl from '../assets/logo.png';
import { Money } from '../../domain/money';
import { fmtMoney } from '../../reporting/format';
import { mainPeriods } from '../../reporting/historical';
import { buildMetrics } from '../../reporting/metrics';
import { nextQuarterLabel, ytdLabel } from '../../reporting/management';
import { app, companyName } from '../app';
import { emptyState, flattenControls, note, page, resizeCharts, withStillCharts } from '../components';
import { h, type Child } from '../dom';
import { customStatementBody } from './custom';
import { healthScreen } from './health';
import { homeScreen } from './home';
import { monthlyScreen } from './monthly';
import { outlookScreen } from './outlook';
import { pipelineScreen } from './pipeline';
import { statementRows, statementTable, type StatementTab } from './statements';
import { ytdScreen } from './ytd';

/**
 * The investor report: pick the sections, check the preview, then Download PDF
 * opens the browser's print window, where "Save as PDF" makes the file.
 * Choices are remembered in this browser only.
 */

type SectionId = 'cover' | 'snapshot' | 'income' | 'balance' | 'cashflow' | 'custom' | 'ytd' | 'outlook' | 'monthly' | 'pipeline' | 'flags' | 'health';

interface Section {
  id: SectionId;
  label: string;
  emoji: string;
  needs: 'historical' | 'pack' | 'any';
  onByDefault: boolean;
  /** Wide tables print on landscape pages. */
  wide?: boolean;
}

const SECTIONS: Section[] = [
  { id: 'cover', label: 'Cover page with contents', emoji: '📒', needs: 'any', onByDefault: true },
  { id: 'snapshot', label: 'Investor snapshot', emoji: '📊', needs: 'pack', onByDefault: true },
  { id: 'income', label: 'Income statement', emoji: '📚', needs: 'historical', onByDefault: true },
  { id: 'balance', label: 'Balance sheet', emoji: '📚', needs: 'historical', onByDefault: true },
  { id: 'cashflow', label: 'Cash flow statement', emoji: '📚', needs: 'historical', onByDefault: true },
  { id: 'custom', label: 'My statements', emoji: '🧩', needs: 'any', onByDefault: true },
  { id: 'ytd', label: 'Year to date', emoji: '📅', needs: 'pack', onByDefault: true },
  { id: 'outlook', label: 'Outlook for next quarter', emoji: '🔭', needs: 'pack', onByDefault: true, wide: true },
  { id: 'monthly', label: 'Monthly tracker', emoji: '🗓️', needs: 'pack', onByDefault: false, wide: true },
  { id: 'pipeline', label: 'Sales pipeline', emoji: '🤝', needs: 'pack', onByDefault: true, wide: true },
  { id: 'flags', label: 'Flags raised in the workbook', emoji: '🚩', needs: 'historical', onByDefault: false },
  { id: 'health', label: 'Health check', emoji: '🩺', needs: 'any', onByDefault: false },
];

interface Options { title: string; sections: SectionId[] }
const KEY = 'books.report';

function loadOptions(): Options {
  const fallback: Options = { title: 'Investor report', sections: SECTIONS.filter((s) => s.onByDefault).map((s) => s.id) };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Options> | null;
    if (!saved) return fallback;
    const known = new Set(SECTIONS.map((s) => s.id));
    return {
      title: typeof saved.title === 'string' && saved.title.trim() ? saved.title : fallback.title,
      sections: Array.isArray(saved.sections) ? saved.sections.filter((id): id is SectionId => known.has(id as SectionId)) : fallback.sections,
    };
  } catch {
    return fallback;
  }
}

function saveOptions(o: Options): void {
  try { localStorage.setItem(KEY, JSON.stringify(o)); } catch { /* the choice just isn't remembered */ }
}

const available = (s: Section): boolean => {
  if (s.id === 'custom') return app.state.customViews.some((v) => v.metricIds.length > 0);
  return s.needs === 'any' ? Boolean(app.state.historical || app.state.pack) : Boolean(app.state[s.needs]);
};

/** Most sections are one sheet; "My statements" is one sheet per statement. */
function buildSheets(s: Section): HTMLElement[] {
  if (s.id !== 'custom') return [buildSheet(s)];
  const all = buildMetrics(app.state.historical, app.state.pack);
  return app.state.customViews.filter((v) => v.metricIds.length).map((v) =>
    sheet({ ...s, label: v.name, wide: v.showMonths }, ...customStatementBody(v, all)));
}

/** A screen reused in the report: no page title, no buttons, boxes turned into text. */
function reuse(el: HTMLElement): HTMLElement {
  el.querySelector('.page-header')?.remove();
  flattenControls(el);
  return el;
}

function sheet(s: Section, ...content: Child[]): HTMLElement {
  return h('article', { class: `sheet ${s.wide ? 'wide' : ''}` },
    h('header', { class: 'sheet-head' }, h('h1', null, h('span', { class: 'h1-emoji', 'aria-hidden': 'true' }, s.emoji), s.label)),
    ...content);
}

function statementSheet(s: Section, which: StatementTab): HTMLElement {
  const set = app.state.historical!;
  const table = statementTable(statementRows(set, which), mainPeriods(set), app.state.settings.tableDecimals);
  const flagged = table.querySelector('.differs');
  return sheet(s, table, flagged ? note('⚠ marks a total that differs from the one written in the company’s workbook.', 'warn') : null);
}

function coverSheet(o: Options, chosen: Section[]): HTMLElement {
  const lines: string[] = [];
  const set = app.state.historical;
  const pack = app.state.pack;
  if (set) {
    const ps = mainPeriods(set);
    if (ps.length) lines.push(`Financial statements ${ps[0]!.label} to ${ps.at(-1)!.label}`);
  }
  if (pack) {
    lines.push(`Year to date: ${ytdLabel(pack)}`);
    lines.push(`Outlook: ${nextQuarterLabel(pack)}`);
  }
  const prepared = new Date().toLocaleDateString('en-SG', { day: 'numeric', month: 'long', year: 'numeric' });
  return h('article', { class: 'sheet cover' },
    h('div', { class: 'cover-top' },
      h('span', { class: 'logo-sticker' }, h('img', { src: logoUrl, alt: 'Castomize', width: 207, height: 30 })),
      h('span', { class: 'pill pill-warn' }, 'Confidential')),
    h('div', { class: 'cover-main' },
      h('h1', { class: 'cover-title' }, o.title),
      h('p', { class: 'cover-company' }, companyName()),
      h('ul', { class: 'cover-periods' }, lines.map((l) => h('li', null, l))),
      h('p', { class: 'cover-date' }, `Prepared ${prepared}`)),
    chosen.length ? h('div', { class: 'cover-contents' },
      h('h2', null, 'Contents'),
      h('ol', null, chosen.map((c) => h('li', null, c.label)))) : null);
}

function flagsSheet(s: Section): HTMLElement {
  const set = app.state.historical!;
  return sheet(s, set.flags.length
    ? h('ol', { class: 'flag-list' }, set.flags.map((f) => h('li', null,
      h('h3', null, h('span', { class: 'flag' }, f.code), ' ', f.title, f.amount ? ` (${fmtMoney(Money.of(f.amount))})` : ''),
      h('p', { class: 'pre' }, f.what))))
    : h('p', null, 'The workbook lists no flags.'));
}

function buildSheet(s: Section): HTMLElement {
  const noop = () => undefined;
  switch (s.id) {
    case 'snapshot': return sheet(s, reuse(homeScreen()));
    case 'income': return statementSheet(s, 'is');
    case 'balance': return statementSheet(s, 'bs');
    case 'cashflow': return statementSheet(s, 'cf');
    case 'ytd': return sheet(s, reuse(ytdScreen()));
    case 'outlook': return sheet(s, reuse(outlookScreen(noop)));
    case 'monthly': return sheet(s, reuse(monthlyScreen(noop)));
    case 'pipeline': return sheet(s, reuse(pipelineScreen(noop)));
    case 'flags': return flagsSheet(s);
    case 'health': return sheet(s, reuse(healthScreen()));
    default: return h('div');
  }
}

/** Page numbers and the company name at the bottom of every printed page. */
function setPrintFooter(text: string): void {
  let style = document.getElementById('print-footer') as HTMLStyleElement | null;
  if (!style) {
    style = h('style', { id: 'print-footer' });
    document.head.appendChild(style);
  }
  style.textContent = `@page {
    @bottom-left { content: ${JSON.stringify(text)}; font-family: Montserrat, sans-serif; font-size: 8pt; color: #666; }
    @bottom-right { content: "Page " counter(page) " of " counter(pages); font-family: Montserrat, sans-serif; font-size: 8pt; color: #666; }
  }`;
}

function download(): void {
  resizeCharts();
  window.print();
}

export function reportScreen(rerender: () => void): HTMLElement {
  if (!app.state.historical && !app.state.pack) {
    return page('Export PDF', null, emptyState('Nothing to export yet', 'Load your spreadsheets first, then come back here to make the investor report.', { label: 'Load spreadsheets', href: '#/data' }));
  }
  const o = loadOptions();
  const choices = SECTIONS.filter(available);
  const chosen = choices.filter((s) => o.sections.includes(s.id));
  const update = (change: Partial<Options>) => { saveOptions({ ...o, ...change }); rerender(); };

  const options = h('div', { class: 'card report-options' },
    h('h2', null, 'What goes in the PDF'),
    h('label', { class: 'stack report-title' }, 'Report title',
      h('input', { value: o.title, maxlength: 80, onchange: (e: Event) => update({ title: (e.target as HTMLInputElement).value.trim() || 'Investor report' }) })),
    h('div', { class: 'check-grid' }, choices.map((s) => h('label', { class: `check-option ${o.sections.includes(s.id) ? 'on' : ''}` },
      h('input', {
        type: 'checkbox', checked: o.sections.includes(s.id),
        onchange: (e: Event) => {
          const on = (e.target as HTMLInputElement).checked;
          update({ sections: SECTIONS.map((x) => x.id).filter((id) => (id === s.id ? on : o.sections.includes(id))) });
        },
      }),
      h('span', null, s.label)))),
    h('div', { class: 'actions' },
      h('button', { class: 'button primary', onclick: download, disabled: chosen.length === 0 }, '📄 Download PDF'),
      h('button', { class: 'button small ghost', onclick: () => update({ sections: choices.map((s) => s.id) }) }, 'Select all'),
      h('button', { class: 'button small ghost', onclick: () => update({ sections: [] }) }, 'Clear')),
    note('Download PDF opens your browser’s print window. Choose “Save as PDF” as the destination. Statements print upright; wide tables print sideways.'));

  setPrintFooter(`${companyName()} · ${o.title}`);

  // Build the sheets read-only, with still charts, whatever the Edit switch says.
  const wasEditing = app.editing;
  app.editing = false;
  let sheets: HTMLElement[];
  try {
    sheets = withStillCharts(() => chosen.flatMap((s) => (s.id === 'cover' ? [coverSheet(o, chosen.filter((c) => c.id !== 'cover'))] : buildSheets(s))));
  } finally {
    app.editing = wasEditing;
  }

  const doc = h('div', { class: 'report-doc' },
    sheets.length ? sheets : h('p', { class: 'muted center' }, 'Tick at least one section to see the preview.'));

  const screen = page('Export PDF',
    h('button', { class: 'button primary', onclick: download, disabled: chosen.length === 0 }, '📄 Download PDF'),
    options,
    h('h2', { class: 'preview-title' }, 'Preview'),
    doc);
  screen.classList.add('report-screen');
  return screen;
}
