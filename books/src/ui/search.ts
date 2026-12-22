import { buildMetrics, headlinePoint, searchMetrics, type Metric } from '../reporting/metrics';
import { app } from './app';
import { clear, h } from './dom';
import { fmtMetric } from './screens/metric';

/** Shown when the box is empty: the figures people ask about most. */
const SUGGESTED = ['revenue', 'profit', 'cash', 'burn', 'runway', 'gross-margin', 'pipeline-committed'];

/**
 * The search bar: type part of a figure's name (or a word like "sales" or
 * "bank"), pick it with the arrows and Enter, or click it. It opens the figure
 * on its own page. Press / anywhere to jump into the box.
 */
export function searchBox(): HTMLElement {
  let index: Metric[] | null = null;
  const all = () => (index ??= buildMetrics(app.state.historical, app.state.pack));
  let results: Metric[] = [];
  let active = -1;
  const hasData = () => Boolean(app.state.historical || app.state.pack);

  const input = h('input', {
    type: 'search', class: 'search-input', autocomplete: 'off', spellcheck: 'false',
    placeholder: placeholder(),
    'aria-label': 'Search a figure', role: 'combobox', 'aria-expanded': 'false', 'aria-controls': 'search-results', 'aria-autocomplete': 'list',
  });
  const list = h('ul', { id: 'search-results', class: 'search-results', role: 'listbox', hidden: true });

  const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); };
  const go = (m: Metric | undefined) => {
    if (!m) return;
    close();
    input.value = '';
    input.blur();
    location.hash = `#/metric/${encodeURIComponent(m.id)}`;
  };

  const show = () => {
    const q = input.value.trim();
    results = q ? searchMetrics(all(), q) : SUGGESTED.map((id) => all().find((m) => m.id === id)).filter((m): m is Metric => Boolean(m));
    active = results.length ? Math.min(Math.max(active, 0), results.length - 1) : -1;
    clear(list);
    if (!hasData()) list.append(h('li', { class: 'sr-empty' }, 'Load your spreadsheets first, on the Data page.'));
    else if (!results.length) list.append(h('li', { class: 'sr-empty' }, `No figure matches “${q}”. Try revenue, cash, salary or a line name.`));
    else {
      if (!q) list.append(h('li', { class: 'sr-head', role: 'presentation' }, 'Popular figures'));
      results.forEach((m, i) => {
        const p = headlinePoint(m);
        list.append(h('li', {
          id: `sr-${i}`, role: 'option', class: i === active ? 'active' : '', 'aria-selected': String(i === active),
          onmousedown: (e: Event) => e.preventDefault(), // keep the box focused while clicking
          onmouseenter: () => { active = i; mark(); },
          onclick: () => go(m),
        },
        h('span', { class: 'sr-text' }, h('span', { class: 'sr-name' }, m.name), h('span', { class: 'sr-group' }, m.group)),
        p ? h('span', { class: 'sr-figure' },
          h('span', { class: `sr-value ${p.value.isNegative() ? 'neg' : ''}` }, fmtMetric(m.unit, p.value, true)),
          h('span', { class: 'sr-period' }, p.period)) : null));
      });
    }
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    mark();
  };

  const mark = () => {
    list.querySelectorAll('li[role=option]').forEach((li, i) => {
      li.classList.toggle('active', i === active);
      li.setAttribute('aria-selected', String(i === active));
      if (i === active) { input.setAttribute('aria-activedescendant', li.id); (li as HTMLElement).scrollIntoView({ block: 'nearest' }); }
    });
  };

  input.addEventListener('input', () => { active = 0; show(); });
  // The figures are gathered again each time, so imports and edits show up straight away.
  input.addEventListener('focus', () => { index = null; show(); });
  input.addEventListener('blur', () => setTimeout(close, 120));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && results.length) { e.preventDefault(); active = (active + 1) % results.length; mark(); }
    else if (e.key === 'ArrowUp' && results.length) { e.preventDefault(); active = (active - 1 + results.length) % results.length; mark(); }
    else if (e.key === 'Enter') { e.preventDefault(); go(results[active]); }
    else if (e.key === 'Escape') { close(); input.blur(); }
  });

  return h('div', { class: 'search', role: 'search' },
    h('span', { class: 'search-icon', 'aria-hidden': 'true' }),
    input,
    h('kbd', { class: 'search-key', 'aria-hidden': 'true', title: 'Press / to search' }, '/'),
    list);
}

const placeholder = () => (app.state.historical || app.state.pack ? 'Search a figure: revenue, cash, burn…' : 'Load spreadsheets to search figures');

/** Keeps the search bar's hint in step with whether spreadsheets are loaded. */
export function syncSearch(): void {
  const box = document.querySelector<HTMLInputElement>('.search-input');
  if (box) box.placeholder = placeholder();
}

// Press / anywhere (outside a text box) to jump into the search bar.
document.addEventListener('keydown', (e) => {
  if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target as HTMLElement;
  if (t.closest('input, textarea, select, [contenteditable]')) return;
  const box = document.querySelector<HTMLInputElement>('.search-input');
  if (box) { e.preventDefault(); box.focus(); }
});
