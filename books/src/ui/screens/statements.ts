import { Money } from '../../domain/money';
import type { HistPeriod, HistoricalSet, PeriodValues } from '../../domain/datasets';
import { slug } from '../../import/grid';
import { fmtMoney, fmtNum } from '../../reporting/format';
import { balanceSheet, cashFlow, detailLinesFor, incomeStatement, mainPeriods, type Row } from '../../reporting/historical';
import { app, persist } from '../app';
import { card, emptyState, figureInput, note, page } from '../components';
import { h, toast } from '../dom';

export type StatementTab = 'is' | 'bs' | 'cf';

let showAll = false;
let tab: StatementTab = 'is';

/** One calculated row: the figures the app adds up, marked ! where the workbook shows something else. */
function rowView(r: Row, periods: HistPeriod[], decimals: number, extraClass = ''): HTMLElement {
  if (r.kind === 'heading') return h('tr', { class: 'row-heading' }, h('td', { colspan: periods.length + 1 }, r.label));
  return h('tr', { class: `row-${r.kind} ${extraClass}` },
    h('td', null, r.label, r.flag ? h('a', { class: 'flag', href: '#/statements', title: `See flag ${r.flag} below` }, r.flag) : null),
    periods.map((p) => {
      const v = r.values[p.id] ?? null;
      const stated = r.stated?.[p.id];
      const differs = v && stated != null && !v.equals(Money.of(stated));
      return h('td', { class: `num ${v?.isNegative() ? 'neg' : ''} ${differs ? 'differs' : ''}`, title: differs ? `The workbook shows ${fmtMoney(Money.of(stated!))}` : undefined },
        fmtNum(v, decimals), differs ? h('span', { class: 'diff-mark', 'aria-label': 'differs from the workbook' }, '!') : '');
    }));
}

function head(periods: HistPeriod[]): HTMLElement {
  return h('thead', null, h('tr', null,
    h('th', null, 'S$'),
    periods.map((p) => h('th', { class: 'num' }, p.label, h('div', { class: 'th-sub' }, p.basis, p.months && p.months !== 12 && !/\d+M\b/.test(p.basis) ? ` · ${p.months} months` : '')))));
}

export function statementRows(set: HistoricalSet, which: StatementTab): Row[] {
  return which === 'is' ? incomeStatement(set) : which === 'bs' ? balanceSheet(set).rows : cashFlow(set).rows;
}

export function statementTable(rows: Row[], periods: HistPeriod[], decimals: number): HTMLElement {
  return h('div', { class: 'table-wrap' },
    h('table', { class: 'statement' }, head(periods), h('tbody', null, rows.map((r) => rowView(r, periods, decimals)))));
}

/**
 * The same statement with every imported figure in a box you can change.
 * Totals stay calculated, so they follow your changes straight away.
 */
function editableTable(set: HistoricalSet, which: StatementTab, periods: HistPeriod[], decimals: number, rerender: () => void): HTMLElement {
  const periodName = (pid: string) => { const p = set.periods.find((x) => x.id === pid); return p ? `${p.label} ${p.basis}` : pid; };
  const commit = async (target: PeriodValues, pid: string, v: string | null, what: string) => {
    const before = structuredClone(app.state.historical!);
    const old = target[pid] ?? null;
    target[pid] = v;
    const show = (x: string | null) => (x == null ? 'empty' : fmtMoney(Money.of(x)));
    await persist({ kind: 'edit', summary: `Changed ${what}, ${periodName(pid)}: ${show(old)} → ${show(v)}`, historicalSnapshot: before });
    toast('Saved');
    rerender();
  };
  const editRow = (label: string, key: string, values: PeriodValues, cls = 'row-detail') =>
    h('tr', { class: `${cls} row-edit` },
      h('td', null, label),
      periods.map((p) => h('td', { class: 'num' },
        figureInput(values[p.id], `${label}, ${p.label} ${p.basis}`, `${which}:${key}:${p.id}`, (v) => void commit(values, p.id, v, `"${label}"`)))));

  const body: HTMLElement[] = [];
  for (const r of statementRows(set, which)) {
    if (which === 'is' && r.kind === 'line') {
      if (r.id === 'income-tax-expense') {
        const key = slug('Income tax expense');
        set.incomeStatementStated[key] ??= Object.fromEntries(set.periods.map((p) => [p.id, null]));
        body.push(editRow(r.label, key, set.incomeStatementStated[key]!, 'row-line'));
        continue;
      }
      const lines = detailLinesFor(set, r.id);
      body.push(rowView(r, periods, decimals, 'row-group'));
      for (const l of lines) body.push(editRow(l.label, l.id, l.values));
      continue;
    }
    if (r.kind === 'line' && which !== 'is') {
      const line = (which === 'bs' ? set.balanceSheet.lines : set.cashFlow.lines).find((l) => l.id === r.id);
      if (line) { body.push(editRow(line.label, line.id, line.values, 'row-line')); continue; }
    }
    body.push(rowView(r, periods, decimals));
  }
  return h('div', { class: 'table-wrap' }, h('table', { class: 'statement edit-table' }, head(periods), h('tbody', null, body)));
}

export function statementsScreen(rerender: () => void): HTMLElement {
  const set = app.state.historical;
  if (!set) {
    return page('Financial statements', null, emptyState('No statements loaded', 'Import the financial statements workbook to see past years here.', { label: 'Load spreadsheets', href: '#/data' }));
  }
  const periods = showAll ? set.periods : mainPeriods(set);
  const d = app.state.settings.tableDecimals;
  const tabs = h('div', { class: 'tabs', role: 'tablist' },
    ([['is', 'Income statement'], ['bs', 'Balance sheet'], ['cf', 'Cash flow']] as const).map(([id, label]) =>
      h('button', { role: 'tab', class: `tab ${tab === id ? 'active' : ''}`, 'aria-selected': tab === id ? 'true' : 'false', onclick: () => { tab = id; rerender(); } }, label)));

  const explain = app.editing
    ? tab === 'is'
      ? 'Each line of the detailed P&L has its own box. The bold rows are totals and add up by themselves.'
      : 'Type in the boxes; totals add up by themselves. Press Enter or click elsewhere to save.'
    : tab === 'is'
      ? 'Rebuilt from every line of the detailed P&L, then compared with the workbook. A figure marked ! differs.'
      : tab === 'bs'
        ? 'Totals are added up again from the lines. Assets must equal liabilities + equity.'
        : 'Rebuilt from the movements. The last two rows must match.';

  return page('Financial statements', null,
    card(null,
      h('div', { class: 'toolbar' }, tabs,
        h('label', { class: 'toggle', 'data-keep': '' },
          h('input', { type: 'checkbox', checked: showAll, onchange: (e: Event) => { showAll = (e.target as HTMLInputElement).checked; rerender(); } }),
          ' Show "as reported" columns too')),
      note(explain),
      app.editing ? editableTable(set, tab, periods, d, rerender) : statementTable(statementRows(set, tab), periods, d)),
    set.flags.length ? card('Flags raised in the workbook',
      h('p', { class: 'muted' }, 'Issues found in the filed accounts, as written in the Flags sheet. Badges in the tables point here.'),
      h('div', { class: 'flags' }, set.flags.map((f) => h('details', { class: 'flag-item' },
        h('summary', null, h('span', { class: 'flag' }, f.code), ' ', f.title, f.amount ? h('span', { class: 'muted' }, ` · ${fmtMoney(Money.of(f.amount))}`) : null),
        h('p', { class: 'pre' }, f.what),
        f.source ? h('p', { class: 'pre muted' }, f.source) : null)))) : null);
}
