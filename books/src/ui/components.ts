import {
  ArcElement, BarController, BarElement, CategoryScale, Chart, DoughnutController, Legend,
  LinearScale, LineController, LineElement, PointElement, Tooltip, type ChartConfiguration,
} from 'chart.js';
import { isDecimalText, Money } from '../domain/money';
import { fmtNum } from '../reporting/format';
import type { Check, Level } from '../reporting/checks';
import { h, toast, type Child } from './dom';

Chart.register(ArcElement, BarController, BarElement, CategoryScale, DoughnutController, Legend, LinearScale, LineController, LineElement, PointElement, Tooltip);

/** A page: the title on the left, optional buttons or badges on the right. */
export function page(title: string, actions: Child, ...content: Child[]): HTMLElement {
  return h('section', { class: 'page' },
    h('header', { class: 'page-header' },
      h('div', { class: 'page-title' }, h('h1', null, title)),
      actions ? h('div', { class: 'page-actions' }, actions) : null),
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

/** Redraws every chart at its current size (used just before printing). */
export function resizeCharts(): void {
  for (const c of charts) if (c.options.responsive) c.resize();
}

let animateCharts = true;
/** Charts built inside fn are drawn without the grow-in animation (for the PDF report). */
export function withStillCharts<T>(fn: () => T): T {
  animateCharts = false;
  try { return fn(); } finally { animateCharts = true; }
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
function wrapLabel(label: unknown, width = 16): unknown {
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
  const still = !animateCharts;
  let waited = 0;
  const draw = () => {
    // The page may still be on its way in (page transition): wait for it, for up to about two seconds.
    if (!canvas.isConnected) { if (++waited < 120) requestAnimationFrame(draw); return; }
    styleCharts();
    // Report charts keep the size of their preview, which is the size of the printed page,
    // so printing never squeezes or crops them.
    // They are drawn a third larger and shown at the box size, so labels come out smaller and stay clear.
    if (still) { canvas.width = Math.round(box.clientWidth * 1.3); canvas.height = Math.round(height * 1.3); }
    charts.push(new Chart(canvas, {
      ...config,
      options: {
        responsive: !still, maintainAspectRatio: false,
        // Sharper on high-resolution screens and in PDFs.
        devicePixelRatio: Math.max(2, window.devicePixelRatio || 1),
        ...(still ? { animation: false } : {}),
        ...config.options,
      },
    }));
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
    h('h2', null, title),
    h('p', null, text),
    action ? h('a', { class: 'button primary', href: action.href }, action.label) : null);
}

// ---------- Editing figures ----------

/** Reads a typed figure: "1,234.5", "(1,234)", "-1234" or "−1234". Empty means no figure. */
export function parseFigure(raw: string): string | null | 'bad' {
  const t = raw.replace(/[,\s]/g, '').replace(/\u2212/g, '-').replace(/^\((.*)\)$/, '-$1');
  if (!t) return null;
  return isDecimalText(t) ? Money.of(t).round().toString() : 'bad';
}

/** A stored amount shown for typing: "-308143.00" becomes "-308143". */
export const plainFigure = (v: string | null | undefined): string => (v == null ? '' : v.replace(/\.00$/, ''));

/**
 * A box to change one figure. It commits when you press Enter or leave the box,
 * and only if the value really changed.
 */
export function figureInput(value: string | null | undefined, label: string, key: string, commit: (v: string | null) => void, grouped = false): HTMLInputElement {
  // Grouped (1,234,567) where the figure is mostly read, to compare it with a document.
  const shown = () => (grouped ? plainFigure(value).replace(/^-?\d+/, (n) => n.replace(/\B(?=(\d{3})+$)/g, ',')) : plainFigure(value));
  return h('input', {
    class: 'num-input', inputmode: 'decimal', value: shown(), placeholder: '–', 'aria-label': label, 'data-key': key,
    onkeydown: (e: Event) => { if ((e as KeyboardEvent).key === 'Enter') (e.target as HTMLInputElement).blur(); },
    onchange: (e: Event) => {
      const input = e.target as HTMLInputElement;
      const v = parseFigure(input.value);
      if (v === 'bad') { toast('Please type a number. Costs are negative, e.g. -1200', 'error'); input.value = shown(); return; }
      if (v === (value ?? null) || (v && value && Money.of(v).equals(Money.of(value)))) { input.value = shown(); return; }
      commit(v);
    },
  });
}

/**
 * With the Edit switch off, every editing control on the page becomes plain,
 * read-only text and edit-only buttons disappear. Tabs, page actions and anything
 * marked data-keep stay usable.
 */
export function lockEdits(root: HTMLElement): void {
  root.classList.add('viewing');
  root.querySelectorAll<HTMLElement>('input, select, textarea, button').forEach((el) => {
    if (el.closest('[data-keep], .page-actions, .tabs')) return;
    if (el instanceof HTMLButtonElement) { el.hidden = true; return; }
    (el as HTMLInputElement).disabled = true;
    el.tabIndex = -1;
  });
}

/** Turns boxes and lists into plain text, for the PDF report. */
export function flattenControls(root: HTMLElement): void {
  root.querySelectorAll('button, .save-bar').forEach((el) => el.remove());
  root.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select').forEach((el) => {
    let text: string;
    if (el instanceof HTMLSelectElement) text = el.selectedOptions[0]?.textContent ?? '';
    else if (el.type === 'checkbox') text = el.checked ? '✓' : '';
    else if (!el.value.trim()) text = '–';
    else if (el.classList.contains('num-input')) {
      const v = parseFigure(el.value);
      text = v && v !== 'bad' ? fmtNum(Money.of(v), Money.of(v).amount.isInteger() ? 0 : 2) : el.value;
    } else text = el.value;
    el.replaceWith(h('span', { class: `flat ${text.startsWith('(') ? 'neg' : ''}` }, text));
  });
}
