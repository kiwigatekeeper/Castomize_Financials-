import { freeLeft } from '../import/openrouter';
import { finishConnecting, forgetFreeAi, freeAi, OPENROUTER, pageAddress, startConnecting } from '../store/free-ai';
import { chooseReader, reader, readers } from '../store/reader';
import { card, note } from './components';
import { h, toast } from './dom';
import { confirmBox } from './host';

/**
 * "Connect OpenRouter": the free AI. The sign-in opens in another tab, so files
 * already dropped here stay in line; this page notices when it is done.
 */

let waiting = false;

async function connect(changed: () => void): Promise<void> {
  // Opened straight from the click: a tab opened later would be blocked.
  const tab = window.open('', '_blank');
  try {
    const url = await startConnecting();
    waiting = true;
    if (tab) { tab.opener = null; tab.location.href = url; changed(); } else location.href = url;
  } catch (e) {
    tab?.close();
    waiting = false;
    toast((e as Error).message, 'error');
  }
}

const facts = () => h('ul', { class: 'small-print key-facts' },
  h('li', null, 'Free: Gemma 4 is an AI made by Google. OpenRouter passes your document to it, up to 50 requests a day, and only its free version is ever used.'),
  h('li', null, 'Your document goes to OpenRouter, then to Google, only when you press a button that says so. Google is listed as keeping it for up to 55 days and not training on it. Don’t send what must not be stored there.'),
  h('li', null, 'Only that document is sent, with your company’s name. To match the payments of a bank statement, those payments and the names of your tracker’s lines are sent too. The other figures saved in Financials never leave this browser.'));

export function freeAiCard(changed: () => void, opts: { compact?: boolean } = {}): HTMLElement | null {
  const on = freeAi();
  if (!on) {
    return card(opts.compact ? 'Let a free AI read it' : 'Read any document with a free AI',
      h('p', null, 'Gemma 4 can read scans, photos, financial reports and investor decks, and say where each figure belongs. There is no key to copy: you sign in to OpenRouter, a free account, and come back here.'),
      h('div', { class: 'actions' }, h('button', { class: 'button primary', onclick: () => void connect(changed) }, 'Connect OpenRouter')),
      waiting ? note('Finish in the OpenRouter tab. This page carries on by itself as soon as you approve.') : null,
      facts());
  }
  waiting = false;
  const left = h('span', { class: 'muted' });
  void freeLeft().then((l) => { if (l) left.textContent = `${l.left} of ${l.limit} free requests left today`; });
  const both = readers().length > 1;
  return card('Free AI', h('div', { class: 'claude-key' },
    h('div', { class: 'key-status' },
      h('span', { class: 'key-dot', 'aria-hidden': 'true' }), h('span', null, 'Connected to OpenRouter: Gemma 4 reads your documents'), left,
      h('button', {
        class: 'button small ghost',
        onclick: async () => {
          if (!(await confirmBox('Disconnect OpenRouter in this browser? You can connect it again at any time.'))) return;
          forgetFreeAi();
          toast('Disconnected here. To remove the connection for good, delete “Financials” under Keys on openrouter.ai.');
          changed();
        },
      }, 'Disconnect')),
    both ? h('div', { class: 'form-grid' }, h('label', null, 'Documents are read by',
      h('select', { onchange: (e: Event) => { chooseReader((e.target as HTMLSelectElement).value as 'free' | 'claude'); changed(); } },
        readers().map((r) => h('option', { value: r.who, selected: r.who === reader()?.who }, r.who === 'free' ? 'Gemma 4 (free)' : `${r.label} (paid, with your key)`))))) : null,
    opts.compact ? null : facts(),
    opts.compact ? null : h('p', { class: 'muted small-print' }, 'The connection is kept in this browser only. You can end it at any time on ',
      h('a', { href: `${OPENROUTER}/settings/keys`, target: '_blank', rel: 'noopener noreferrer' }, 'openrouter.ai, under Keys'), ', where it is called “Financials”.')));
}

/** The page OpenRouter sends the person back to. It finishes the connection, then steps aside. */
export async function connectingPage(root: HTMLElement): Promise<void> {
  const show = (title: string, text: string, ok: boolean) => root.replaceChildren(h('div', { class: 'boot' },
    h('h1', null, title), h('p', null, text),
    h('p', null, h('a', { class: 'button primary', href: `${pageAddress()}#/imports` }, ok ? 'Continue here' : 'Back to Financials'))));
  root.replaceChildren(h('div', { class: 'boot' }, h('div', { class: 'boot-spinner' }), h('p', null, 'Connecting OpenRouter…')));
  try {
    await finishConnecting();
    show('Connected', 'You can close this tab and go back to the one where Financials was open, or continue here.', true);
  } catch (e) {
    show('Not connected', (e as Error).message, false);
  }
  // The code in the address has been used: it should not stay in the browser's history.
  history.replaceState(null, '', pageAddress());
}

