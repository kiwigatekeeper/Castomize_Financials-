import {
  ArcElement, BarController, BarElement, CategoryScale, Chart, DoughnutController, Legend,
  LinearScale, LineController, LineElement, PointElement, Tooltip, type ChartConfiguration,
} from 'chart.js';
import type { Money } from '../domain/money';
import { fmtNum } from '../reporting/format';
import type { Check, Level } from '../reporting/checks';
import { h, type Child } from './dom';

Chart.register(ArcElement, BarController, BarElement, CategoryScale, DoughnutController, Legend, LinearScale, LineController, LineElement, PointElement, Tooltip);

/**
 * A page: title on the left. Text in the second slot becomes a line under the title;
 * elements (buttons, badges) sit on the right.
 */
export function page(title: string, subtitle: Child, ...content: Child[]): HTMLElement {
  const isText = typeof subtitle === 'string' || typeof subtitle === 'number';
  return h('section', { class: 'page' },
    h('header', { class: 'page-header' },
      h('div', { class: 'page-title' }, h('h1', null, title), isText ? h('p', { class: 'subtitle' }, subtitle) : null),
      !isText && subtitle ? h('div', { class: 'page-actions' }, subtitle) : null),
    ...content);
}

export function card(title: string | null, ...content: Child[]): HTMLElement {
  return h('div', { class: 'card' }, title ? h('h2', null, title) : null, ...content);
}

/** A titled section without a card around it, for rows of KPI tiles. */
export function group(title: string, ...content: Child[]): HTMLElement {
  return h('section', { class: 'group' }, h('h2', null, title), ...content);
}

/** A KPI tile: the number is shown big, above its label (the label stays first for screen readers). */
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

const compact = new Intl.NumberFormat('en-SG', { notation: 'compact', maximumFractionDigits: 1 });
let chartsStyled = false;

/** Chart look shared by every chart: ink outlines, rounded bars, the site's fonts. */
function styleCharts(): void {
  if (chartsStyled) return;
  chartsStyled = true;
  const ink = css('--ink');
  Chart.defaults.font.family = css('--font');
  Chart.defaults.font.size = 12;
  Chart.defaults.color = '#444';
  Chart.defaults.borderColor = css('--line');
  Chart.defaults.elements.bar.borderWidth = 2;
  Chart.defaults.elements.bar.borderColor = ink;
  Chart.defaults.elements.bar.borderRadius = 8;
  Chart.defaults.elements.bar.borderSkipped = false;
  Chart.defaults.elements.arc.borderWidth = 2;
  Chart.defaults.elements.arc.borderColor = ink;
  Chart.defaults.elements.line.borderWidth = 3;
  Chart.defaults.elements.line.tension = 0.25;
  Chart.defaults.elements.point.radius = 4;
  Chart.defaults.elements.point.hoverRadius = 6;
  Chart.defaults.elements.point.borderWidth = 2;
  Chart.defaults.plugins.legend.labels.usePointStyle = true;
  Chart.defaults.plugins.legend.labels.padding = 16;
  Chart.defaults.plugins.tooltip.backgroundColor = ink;
  Chart.defaults.plugins.tooltip.cornerRadius = 10;
  Chart.defaults.plugins.tooltip.padding = 10;
  Chart.defaults.plugins.tooltip.titleFont = { family: css('--head'), weight: 500, size: 13 };
  Chart.defaults.set('scales.category', { grid: { display: false }, border: { color: ink, width: 2 }, ticks: { maxRotation: 0, autoSkip: false } });
  Chart.defaults.set('scales.linear', {
    border: { display: false },
    ticks: { callback: (v: number | string) => (typeof v === 'number' ? compact.format(v) : v) },
  });
  const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const anim = Chart.defaults.animation;
  if (anim) { anim.duration = calm ? 0 : 700; anim.easing = 'easeOutQuart'; }
}

/** Splits a long axis label over two or three lines instead of tilting it. */
function wrapLabel(label: unknown, width = 18): unknown {
  if (typeof label !== 'string' || label.length <= width) return label;
  const lines: string[] = [];
  let line = '';
  for (const word of label.split(' ')) {
    if (line && (line + ' ' + word).length > width) { lines.push(line); line = word; } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines;
}

export function chart(config: ChartConfiguration, height = 260): HTMLElement {
  const canvas = h('canvas', { role: 'img', 'aria-label': 'Chart' });
  const box = h('div', { class: 'chart-box', style: `height:${height}px` }, canvas);
  if (config.type !== 'doughnut' && config.data.labels) config.data.labels = config.data.labels.map((l) => wrapLabel(l));
  const draw = () => {
    if (!canvas.isConnected) return;
    styleCharts();
    charts.push(new Chart(canvas, { ...config, options: { responsive: true, maintainAspectRatio: false, ...config.options } }));
  };
  // Draw once the page is on screen and the fonts are ready, so the bars grow in with the right letters.
  queueMicrotask(() => { void (document.fonts?.ready ?? Promise.resolve()).then(() => requestAnimationFrame(draw)); });
  return box;
}

export const palette = () => [css('--c1'), css('--c2'), css('--c3'), css('--c4'), css('--c5'), css('--c6'), css('--c7')];

/** Colours for lines, which need more contrast than the pastel bar colours. */
export const lineColors = () => [css('--ink'), css('--coral'), css('--brand-red')];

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
