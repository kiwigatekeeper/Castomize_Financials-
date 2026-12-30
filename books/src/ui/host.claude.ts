import '../claude/claude.css';
import { hot, use } from '../claude/bridge';
import { onStatus, saveStatus } from '../claude/status';
import { flush, reopen } from '../store/db.claude';
import { resizeCharts } from './components';
import { h, toast } from './dom';
import { FACES } from './fonts';
import type { Kept } from './host';

/**
 * Takes the place of host.ts in the copy that runs inside Claude. Pages there
 * cannot open the browser's own question, print or download windows, so
 * questions are asked in the page, and files are handed to Claude to save.
 */

export type { Kept };

// ---------- questions ----------

interface Question<T> { title: string; body?: HTMLElement[]; yes: string; danger?: boolean; answer: () => T | undefined; focus?: () => HTMLElement }

/** Resolves with the answer, or null when the person cancels or presses Escape. */
function ask<T>(q: Question<T>): Promise<T | null> {
  return new Promise((resolve) => {
    let result: T | null = null;
    const yes = h('button', { class: `button ${q.danger ? 'danger' : 'primary'}`, type: 'submit' }, q.yes);
    const box: HTMLDialogElement = h('dialog', { class: 'ask', 'aria-labelledby': 'ask-title' },
      h('form', {
        onsubmit: (e: Event) => {
          e.preventDefault();
          const a = q.answer();
          if (a === undefined) return;
          result = a;
          box.close();
        },
      },
      h('p', { id: 'ask-title', class: 'ask-title' }, q.title),
      q.body ?? null,
      h('div', { class: 'actions' }, yes, h('button', { class: 'button', type: 'button', onclick: () => box.close() }, 'Cancel'))));
    box.addEventListener('close', () => { box.remove(); resolve(result); });
    document.body.appendChild(box);
    box.showModal();
    (q.focus?.() ?? yes).focus();
  });
}

const DESTRUCTIVE = /^(Delete|Forget|This erases)/;

export async function confirmBox(message: string): Promise<boolean> {
  const verb = message.match(/^(Delete|Forget|Post|Restore)/)?.[0];
  return (await ask({ title: message, yes: verb ?? 'Yes, go ahead', danger: DESTRUCTIVE.test(message), answer: () => true })) === true;
}

export async function askText(message: string, initial = ''): Promise<string | null> {
  const input = h('input', { value: initial, maxlength: 200, 'aria-labelledby': 'ask-title' });
  return ask({ title: message, body: [input], yes: 'OK', answer: () => input.value.trim(), focus: () => input });
}

export async function confirmTyped(message: string, word: string): Promise<boolean> {
  const input = h('input', { autocomplete: 'off', spellcheck: 'false', 'aria-label': `Type ${word} to confirm` });
  const right = () => input.value.trim().toUpperCase() === word;
  return (await ask({
    title: message, body: [h('label', { class: 'stack' }, `Type ${word} to confirm.`, input)], yes: 'Confirm', danger: true, focus: () => input,
    answer: () => { if (right()) return true; toast(`Type ${word} first`, 'error'); input.focus(); return undefined; },
  })) === true;
}

// ---------- files ----------

export async function saveFile(filename: string, content: string): Promise<void> {
  const downloads = await use('downloads');
  if (!downloads) { toast('Files cannot be saved from this view. Open the page on claude.ai in a browser.', 'error'); return; }
  try {
    await downloads.save({ filename, data: content });
    toast(`${filename} saved`);
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === 'declined') return;
    toast(code === 'rate_limited' ? 'A download is already waiting for your answer. Try again in a moment.'
      : code === 'host_unavailable' ? 'This app cannot save files. Open the page on claude.ai in a browser.'
      : 'The file could not be saved. Try again.', 'error');
  }
}

/**
 * The report as one file that opens in any browser and offers to print itself.
 * Printing from there gives a real PDF: sharp text, page numbers, upright and
 * sideways pages.
 */
export async function saveReport(doc: HTMLElement, title: string): Promise<void> {
  resizeCharts();
  const copy = doc.cloneNode(true) as HTMLElement;
  const drawn = doc.querySelectorAll('canvas');
  copy.querySelectorAll('canvas').forEach((c, i) => {
    const from = drawn[i]!;
    c.replaceWith(h('img', { src: from.toDataURL('image/png'), alt: from.getAttribute('aria-label') ?? '', class: 'chart-picture' }));
  });
  const page = document.implementation.createHTMLDocument(title);
  const add = <K extends keyof HTMLElementTagNameMap>(parent: HTMLElement, tag: K, text = '') => {
    const el = page.createElement(tag);
    el.textContent = text;
    parent.appendChild(el);
    return el;
  };
  page.documentElement.lang = 'en';
  const charset = page.createElement('meta');
  charset.setAttribute('charset', 'utf-8');
  page.head.prepend(charset);
  add(page.head, 'style', FACES.map(([family, url, weight]) => `@font-face{font-family:'${family}';font-weight:${weight};src:url(${url}) format('woff2')}`).join('\n'));
  document.querySelectorAll('style').forEach((s) => add(page.head, 'style', s.textContent ?? ''));
  add(page.head, 'style', `.chart-picture{width:100%;height:100%;object-fit:contain}
.print-bar{position:sticky;top:0;z-index:9;display:flex;gap:1rem;align-items:center;justify-content:center;flex-wrap:wrap;padding:.8rem;background:#ffe066;border-bottom:3px solid #222}
@media print{.print-bar{display:none!important}}`);
  const bar = add(page.body, 'div');
  bar.className = 'print-bar';
  add(bar, 'button', 'Print or save as PDF').className = 'button primary';
  add(bar, 'span', 'In the print window, choose “Save as PDF” as the destination.');
  const main = add(page.body, 'main');
  main.className = 'report-screen';
  main.appendChild(page.importNode(copy, true));
  add(page.body, 'script', "document.querySelector('.print-bar button').onclick=function(){print()};document.fonts.ready.then(function(){setTimeout(print,400)});");
  const name = title.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Financials report';
  await saveFile(`${name}.html`, `<!DOCTYPE html>\n${page.documentElement.outerHTML}`);
}

// ---------- is it saved? ----------

let bar: HTMLElement | null = null;

/** A message across the bottom while something needs the person. */
function showBar(message: string, ...buttons: HTMLElement[]): void {
  bar?.remove();
  bar = h('div', { class: 'store-bar', role: 'alert' }, h('span', null, message), h('div', { class: 'actions' }, buttons));
  document.body.appendChild(bar);
}
const hideBar = () => { bar?.remove(); bar = null; };

async function showLatest(): Promise<void> {
  if (saveStatus().kind === 'elsewhere' && (saveStatus() as { unsaved: boolean }).unsaved
    && !(await confirmBox('Show the figures saved elsewhere? The last change made in this window is lost.'))) return;
  try {
    await reopen();
    window.dispatchEvent(new Event('financials:reopen'));
  } catch {
    toast('The latest figures could not be opened. Try again.', 'error');
  }
}

export function storageBadge(): HTMLElement {
  const el = h('span', { class: 'local-badge', role: 'status' });
  onStatus((s) => {
    el.textContent = { saved: 'Saved privately', saving: 'Saving…', failed: 'Not saved', elsewhere: 'Changed elsewhere' }[s.kind];
    el.title = 'Your figures are kept in your Claude account, where only you can read them. A file is read by Claude only when you press a button that says so.';
    el.classList.toggle('alert', s.kind === 'failed' || s.kind === 'elsewhere');
    if (s.kind === 'failed') {
      showBar(`Your last change is not saved: ${s.why}. Keep this window open.`,
        h('button', { class: 'button primary', onclick: () => void flush() }, 'Try again'));
    } else if (s.kind === 'elsewhere') {
      showBar(s.unsaved ? 'These figures were changed in another window or device. Your last change here is not saved.' : 'These figures were changed in another window or device.',
        h('button', { class: 'button primary', onclick: () => void showLatest() }, 'Show the latest'),
        ...(s.unsaved ? [h('button', { class: 'button', onclick: async () => { if (await confirmBox('Keep this window’s figures? What was saved elsewhere since you opened this page is replaced.')) void flush({ overwrite: true }); } }, 'Keep this window’s version')] : []));
    } else if (s.kind === 'saved') {
      hideBar();
    }
  });
  return el;
}

// ---------- when Claude publishes a new version of the page ----------

export function start(run: (kept: Kept) => void, keep: () => Kept): void {
  const go = (data: unknown) => {
    const kept = (data ?? {}) as Kept;
    run({
      hash: typeof kept.hash === 'string' && kept.hash.startsWith('#/') ? kept.hash : undefined,
      editing: kept.editing === true,
      pack: typeof kept.pack === 'string' ? kept.pack : undefined,
    });
  };
  const h0 = hot();
  h0?.snapshot?.(keep);
  if (h0?.ready) h0.ready(go); else go(h0?.data);
}
