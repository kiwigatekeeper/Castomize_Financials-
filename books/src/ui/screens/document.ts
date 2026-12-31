import type { Dataset, TableDataset, TransactionsDataset } from '../../domain/datasets';
import { Money } from '../../domain/money';
import { byCategory, monthly, NO_CATEGORY, totals } from '../../reporting/datasets';
import { fmtMoney, inCurrency } from '../../reporting/format';
import { monthLabel } from '../../reporting/management';
import { app } from '../app';
import { card, chart, emptyState, kpi, note, page, palette, toNumber } from '../components';
import { clear, h } from '../dom';
import { fmtMetric } from './metric';

/** One document behind the figures (a bank statement, a P&L), as it was read. For reading only. */

export const dateText = (iso: string | null) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-SG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '–');
/** An amount with cents, in the file's own currency. */
export const money = (m: Money | null, currency?: string) => h('span', { class: m?.isNegative() ? 'neg' : '' }, m ? inCurrency(fmtMoney(m, { decimals: 2 }), currency) : '–');
/** A short amount for tiles: S$193.6k, or S$45 when small. */
export const short = (m: Money, currency?: string) => fmtMetric({ unit: 'money', currency }, m.amount, true);
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function describe(d: Dataset): string {
  if (d.kind === 'transactions') {
    const t = totals(d);
    return `${plural(d.rows.length, 'line')}, ${dateText(t.first)} to ${dateText(t.last)}${d.currency && d.currency !== 'SGD' ? `, in ${d.currency}` : ''}`;
  }
  return `${d.lines.length} lines over ${d.periods.length} periods (${d.periods.map((p) => p.label).slice(0, 4).join(', ')}${d.periods.length > 4 ? '…' : ''})`;
}

let showAll = false;

export function transactionsView(d: TransactionsDataset, rerender: () => void): HTMLElement[] {
  const t = totals(d);
  const ms = monthly(d);
  const cur = d.currency;
  const cats = byCategory(d);
  const hasCats = cats.some((c) => c.category !== NO_CATEGORY);
  const pal = palette();
  const filter = h('input', { type: 'search', class: 'filter-input', placeholder: 'Filter lines: type a word or an amount', 'aria-label': 'Filter lines' });
  const body = h('tbody');
  const newestFirst = [...d.rows].reverse();
  const fill = () => {
    const q = filter.value.trim().toLowerCase();
    const rows = q ? newestFirst.filter((r) => `${r.description} ${r.category ?? ''} ${r.amount} ${dateText(r.date)}`.toLowerCase().includes(q)) : newestFirst;
    clear(body);
    body.append(...rows.slice(0, showAll || q ? 2000 : 100).map((r) => h('tr', null,
      h('td', null, dateText(r.date)), h('td', null, r.description), hasCats ? h('td', null, r.category ?? '') : null,
      h('td', { class: 'num' }, money(Money.of(r.amount), cur)), h('td', { class: 'num' }, money(r.balance ? Money.of(r.balance) : null, cur)))));
  };
  filter.addEventListener('input', fill);
  fill();
  return [
    h('div', { class: 'kpis' },
      kpi('Money in', short(t.moneyIn, cur), `${dateText(t.first)} to ${dateText(t.last)}`),
      kpi('Money out', short(t.moneyOut, cur), plural(d.rows.length, 'line')),
      kpi('Net', short(t.net, cur), 'money in minus money out', t.net.isNegative() ? 'bad' : 'good'),
      t.latestBalance ? kpi('Latest balance', short(t.latestBalance, cur), 'as written in the file') : kpi('Months', String(ms.length), 'with at least one line')),
    card('Month by month',
      chart({
        type: 'bar',
        data: {
          labels: ms.map((m) => monthLabel(m.month)),
          datasets: [
            { label: 'Money in', data: ms.map((m) => toNumber(m.moneyIn)), backgroundColor: pal[4] },
            { label: 'Money out', data: ms.map((m) => toNumber(m.moneyOut)), backgroundColor: pal[3] },
          ],
        },
        options: { plugins: { legend: { position: 'bottom' } }, scales: { x: { stacked: true }, y: { stacked: true } } },
      }, 260),
      h('div', { class: 'table-wrap' }, h('table', null,
        h('thead', null, h('tr', null, h('th', null, 'Month'), h('th', { class: 'num' }, 'Money in'), h('th', { class: 'num' }, 'Money out'), h('th', { class: 'num' }, 'Net'), h('th', { class: 'num' }, 'Balance at month end'))),
        h('tbody', null, ms.map((m) => h('tr', null, h('td', null, monthLabel(m.month)), h('td', { class: 'num' }, money(m.moneyIn, cur)), h('td', { class: 'num' }, money(m.moneyOut, cur)), h('td', { class: 'num' }, money(m.net, cur)), h('td', { class: 'num' }, money(m.closing, cur)))))))),
    hasCats ? card('By category',
      h('div', { class: 'table-wrap' }, h('table', null,
        h('thead', null, h('tr', null, h('th', null, 'Category'), h('th', { class: 'num' }, 'Lines'), h('th', { class: 'num' }, 'Money in'), h('th', { class: 'num' }, 'Money out'), h('th', { class: 'num' }, 'Net'))),
        h('tbody', null, cats.map((c) => h('tr', null, h('td', null, c.category), h('td', { class: 'num' }, String(c.count)), h('td', { class: 'num' }, money(c.moneyIn, cur)), h('td', { class: 'num' }, money(c.moneyOut, cur)), h('td', { class: 'num' }, money(c.net, cur)))))))) : null,
    card('Every line',
      h('div', { class: 'toolbar' }, filter,
        d.rows.length > 100 ? h('button', { class: 'button small', onclick: () => { showAll = !showAll; rerender(); } }, showAll ? 'Show the latest 100' : `Show all ${d.rows.length}`) : null),
      h('div', { class: 'table-wrap' }, h('table', null,
        h('thead', null, h('tr', null, h('th', null, 'Date'), h('th', null, 'Description'), hasCats ? h('th', null, 'Category') : null, h('th', { class: 'num' }, 'Amount'), h('th', { class: 'num' }, 'Balance'))),
        body))),
  ].filter((x): x is HTMLElement => x !== null);
}

export function tableView(d: TableDataset): HTMLElement[] {
  return [card(null,
    h('div', { class: 'table-wrap' }, h('table', { class: 'statement' },
      h('thead', null, h('tr', null, h('th', null, 'Line'), d.periods.map((p) => h('th', { class: 'num' }, p.label)))),
      h('tbody', null, d.lines.map((l) => h('tr', null, h('td', null, l.label),
        d.periods.map((p) => h('td', { class: 'num' }, money(l.values[p.key] != null ? Money.of(l.values[p.key]!) : null, d.currency)))))))),
    note('Search any of these lines with the search bar to see it over time, or add it to My statements.'))];
}


/** The page of one document on the website, where nothing is imported. */
export function documentScreen(rerender: () => void, param = ''): HTMLElement {
  const back = h('a', { class: 'button small', href: '#/data' }, 'All documents');
  const d = app.state.datasets.find((x) => x.id === param.replace(/\/(fill|place)$/, ''));
  if (!d) return page('Document not found', null, emptyState('This document is not here', 'The documents behind the figures are listed under Financials, Data & settings.', { label: 'Data & settings', href: '#/data' }));
  return page(d.name, back, ...(d.kind === 'transactions' ? transactionsView(d, rerender) : tableView(d)));
}
