import { Money } from '../../domain/money';
import type { HistPeriod } from '../../domain/datasets';
import { fmtMoney, fmtNum } from '../../reporting/format';
import { balanceSheet, cashFlow, incomeStatement, mainPeriods, type Row } from '../../reporting/historical';
import { app } from '../app';
import { card, emptyState, note, page, sourceLine } from '../components';
import { h } from '../dom';

let showAll = false;
let tab: 'is' | 'bs' | 'cf' = 'is';

function statementTable(rows: Row[], periods: HistPeriod[], decimals: number): HTMLElement {
  return h('div', { class: 'table-wrap' },
    h('table', { class: 'statement' },
      h('thead', null, h('tr', null,
        h('th', null, 'S$'),
        periods.map((p) => h('th', { class: 'num' }, p.label, h('div', { class: 'th-sub' }, p.basis, p.months && p.months !== 12 && !/\d+M\b/.test(p.basis) ? ` · ${p.months} months` : ''))))),
      h('tbody', null, rows.map((r) => {
        if (r.kind === 'heading') return h('tr', { class: 'row-heading' }, h('td', { colspan: periods.length + 1 }, r.label));
        return h('tr', { class: `row-${r.kind}` },
          h('td', null, r.label, r.flag ? h('a', { class: 'flag', href: '#/statements', title: `See flag ${r.flag} below` }, r.flag) : null),
          periods.map((p) => {
            const v = r.values[p.id] ?? null;
            const stated = r.stated?.[p.id];
            const differs = v && stated != null && !v.equals(Money.of(stated));
            return h('td', { class: `num ${v?.isNegative() ? 'neg' : ''} ${differs ? 'differs' : ''}`, title: differs ? `The workbook shows ${fmtMoney(Money.of(stated!))}` : undefined },
              fmtNum(v, decimals), differs ? ' ⚠' : '');
          }));
      }))));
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

  const rows = tab === 'is' ? incomeStatement(set) : tab === 'bs' ? balanceSheet(set).rows : cashFlow(set).rows;
  const explain = tab === 'is'
    ? 'Rebuilt from every line of the detailed P&L, then compared with the workbook. A ⚠ marks a figure that differs.'
    : tab === 'bs'
      ? 'Totals are added up again from the lines. Assets must equal liabilities + equity.'
      : 'Rebuilt from the movements. The last two rows must match.';

  return page('Financial statements', `${set.company} · ${set.currency}`,
    card(null,
      h('div', { class: 'toolbar' }, tabs,
        h('label', { class: 'toggle' },
          h('input', { type: 'checkbox', checked: showAll, onchange: (e: Event) => { showAll = (e.target as HTMLInputElement).checked; rerender(); } }),
          ' Show "as reported" columns too')),
      note(explain),
      statementTable(rows, periods, d)),
    set.flags.length ? card('Flags raised in the workbook',
      h('p', { class: 'muted' }, 'Issues found in the filed accounts, as written in the Flags sheet. Badges in the tables point here.'),
      h('div', { class: 'flags' }, set.flags.map((f) => h('details', { class: 'flag-item' },
        h('summary', null, h('span', { class: 'flag' }, f.code), ' ', f.title, f.amount ? h('span', { class: 'muted' }, ` · ${fmtMoney(Money.of(f.amount))}`) : null),
        h('p', { class: 'pre' }, f.what),
        f.source ? h('p', { class: 'pre muted' }, f.source) : null)))) : null,
    sourceLine(set.sourceName, set.importedAt));
}
