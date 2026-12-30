import { h } from './dom';
import { resizeCharts } from './components';
import { words } from './words';

/**
 * What the page asks of the place it runs in: questions, downloads, printing.
 * This file is for the public site. "host.claude.ts" takes its place in the
 * copy that runs inside Claude, where the browser's own windows are not allowed.
 */

export const confirmBox = async (message: string): Promise<boolean> => window.confirm(message);

/** Null when the person presses Cancel. */
export const askText = async (message: string, initial = ''): Promise<string | null> => window.prompt(message, initial);

/** Asks the person to type a word before something that cannot be undone. */
export async function confirmTyped(message: string, word: string): Promise<boolean> {
  const answer = window.prompt(`${message}\n\nType ${word} to confirm.`);
  return answer?.trim().toUpperCase() === word;
}

export async function saveFile(filename: string, content: string, type = 'application/json'): Promise<void> {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = h('a', { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function saveReport(_doc: HTMLElement, _title: string): Promise<void> {
  resizeCharts();
  window.print();
}

/** The small label at the top that says where the figures are. */
export const storageBadge = (): HTMLElement => h('span', { class: 'local-badge', title: words.badgeTitle }, words.badge);

/** What to put back when the page restarts by itself. Never happens on the public site. */
export interface Kept { hash?: string; editing?: boolean; pack?: string }
export function start(run: (kept: Kept) => void, _keep: () => Kept): void { run({}); }
