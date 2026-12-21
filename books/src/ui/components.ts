import {
  ArcElement, BarController, BarElement, CategoryScale, Chart, DoughnutController, Legend,
  LinearScale, LineController, LineElement, PointElement, Tooltip, type ChartConfiguration,
} from 'chart.js';
import type { Money } from '../domain/money';
import { fmtNum } from '../reporting/format';
import type { Check, Level } from '../reporting/checks';
import { h, type Child } from './dom';

Chart.register(ArcElement, BarController, BarElement, CategoryScale, DoughnutController, Legend, LinearScale, LineController, LineElement, PointElement, Tooltip);

export function page(title: string, subtitle: Child, ...content: Child[]): HTMLElement {
  return h('section', { class: 'page' },
    h('header', { class: 'page-header' }, h('h1', null, title), subtitle ? h('p', { class: 'subtitle' }, subtitle) : null),
    ...content);
}

export function card(title: string | null, ...content: Child[]): HTMLElement {
  return h('div', { class: 'card' }, title ? h('h2', null, title) : null, ...content);
}

export function kpi(label: string, value: string, note?: string, tone?: 'good' | 'bad' | 'neutral'): HTMLElement {
  return h('div', { class: `kpi ${tone ? `kpi-${tone}` : ''}` },
    h('div', { class: 'kpi-label' }, label),
    h('div', { class: 'kpi-value' }, value),
    note ? h('div', { class: 'kpi-note' }, note) : null);
}

export function sourceLine(name: string, importedAt: string): HTMLElement {
  return h('p', { class: 'source' }, `Source: ${name} · imported ${new Date(importedAt).toLocaleString()}`);
}

export function note(text: Child, kind: 'info' | 'warn' = 'info'): HTMLElement {
  return h('p', { class: `note note-${kind}` }, text);
}

export const levelIcon: Record<Level, string> = { ok: '✓', info: 'i', warn: '!', error: '✕' };

export function checkBadge(checks: Check[]): HTMLElement {
  const errors = checks.filter((c) => c.level === 'error').length;
  const warns = checks.filter((c) => c.level === 'warn').length;
  const tone = errors ? 'error' : warns ? 'warn' : 'ok';
  const text = errors ? `${errors} problem${errors > 1 ? 's' : ''}` : warns ? `${warns} thing${warns > 1 ? 's' : ''} to check` : 'All checks pass';
  return h('a', { class: `pill pill-${tone}`, href: '#/health' }, `${levelIcon[tone]} ${text}`);
}

export interface Column<T> {
  label: string;
  value: (row: T) => Child;
  numeric?: boolean;
  className?: (row: T) => string;
}

export function table<T>(columns: Column<T>[], rows: T[], rowClass?: (row: T) => string): HTMLElement {
  return h('div', { class: 'table-wrap' },
    h('table', null,
      h('thead', null, h('tr', null, columns.map((c) => h('th', { class: c.numeric ? 'num' : '' }, c.label)))),
      h('tbody', null, rows.map((r) =>
        h('tr', { class: rowClass?.(r) ?? '' },
          columns.map((c) => h('td', { class: `${c.numeric ? 'num' : ''} ${c.className?.(r) ?? ''}` }, c.value(r))))))));
}

export function moneyCell(m: Money | null | undefined, decimals = 0): HTMLElement {
  return h('span', { class: m?.isNegative() ? 'neg' : '' }, fmtNum(m, decimals));
}

// ---------- Charts (display only: numbers are converted to floats just for drawing) ----------

const charts: Chart[] = [];

export function destroyCharts(): void {
  while (charts.length) charts.pop()!.destroy();
}

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export function chart(config: ChartConfiguration, height = 260): HTMLElement {
  const canvas = h('canvas', { role: 'img', 'aria-label': 'Chart' });
  const box = h('div', { class: 'chart-box', style: `height:${height}px` }, canvas);
  queueMicrotask(() => {
    Chart.defaults.font.family = css('--font');
    Chart.defaults.color = css('--muted');
    Chart.defaults.borderColor = css('--border');
    charts.push(new Chart(canvas, { ...config, options: { responsive: true, maintainAspectRatio: false, animation: false, ...config.options } }));
  });
  return box;
}

export const palette = () => [css('--c1'), css('--c2'), css('--c3'), css('--c4'), css('--c5'), css('--c6'), css('--c7')];

export function toNumber(m: Money): number {
  return m.amount.toNumber();
}

export function emptyState(title: string, text: string, action?: { label: string; href: string }): HTMLElement {
  return h('div', { class: 'empty' },
    h('div', { class: 'empty-art', 'aria-hidden': 'true' }, '📒'),
    h('h2', null, title),
    h('p', null, text),
    action ? h('a', { class: 'button primary', href: action.href }, action.label) : null);
}
