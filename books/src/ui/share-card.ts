import { makeLock, makePassword, setupCode } from '../store/lock';
import { card, note } from './components';
import { h, toast } from './dom';

/**
 * Makes the password that protects the published figures. It is made and shown
 * here only. What is handed over is the setup code, which can lock figures but
 * not open them.
 */

// Kept while the page is open, so going to another section and back does not lose them.
let made: { password: string; code: string } | null = null;
let noted = false;

async function copy(text: string, what: string): Promise<void> {
  try { await navigator.clipboard.writeText(text); toast(`${what} copied`); } catch { toast('Could not copy. Select the text and copy it yourself.', 'error'); }
}

export function shareCard(rerender: () => void, renew = false): HTMLElement {
  const title = renew ? 'Make a new password' : 'Publish your figures with a password';
  if (!made) {
    return card(title,
      h('p', null, renew
        ? 'The new password replaces the old one at the next update. People who had the old one can no longer open the site after that.'
        : 'Your colleagues and investors open this site and type one password. Without it, the figures cannot be read by anyone, even though the site is public.'),
      h('div', { class: 'actions' }, h('button', {
        class: 'button primary',
        onclick: async (e: Event) => {
          const b = e.currentTarget as HTMLButtonElement;
          b.disabled = true;
          b.textContent = 'Creating…';
          const password = makePassword();
          made = { password, code: setupCode(await makeLock(password)) };
          noted = false;
          rerender();
        },
      }, 'Create the password')));
  }
  const { password, code } = made;
  const steps = card(title,
    h('h3', null, '1. Save the password'),
    h('p', null, 'Keep it somewhere safe, such as a password manager. It is shown only now, and nobody can find it again for you. Do not send it to Claude.'),
    h('p', { class: 'secret', translate: 'no' }, password),
    h('div', { class: 'actions' }, h('button', { class: 'button', onclick: () => void copy(password, 'Password') }, 'Copy the password')),
    h('label', { class: 'toggle' }, h('input', { type: 'checkbox', checked: noted, onchange: (e: Event) => { noted = (e.target as HTMLInputElement).checked; rerender(); } }), ' I have saved the password'),
    noted ? h('div', { class: 'stack share-code' },
      h('h3', null, '2. Send the setup code to Claude'),
      h('p', null, 'Paste it in the chat. It lets Claude lock your figures, and it cannot open them, so it is safe to send.'),
      h('textarea', { class: 'code-box', readonly: true, rows: 5, 'aria-label': 'Setup code', onfocus: (e: Event) => (e.target as HTMLTextAreaElement).select() }, code),
      h('div', { class: 'actions' }, h('button', { class: 'button primary', onclick: () => void copy(code, 'Setup code') }, 'Copy the setup code')),
      note(renew ? 'The old password works until the next update.' : 'The password starts working when Claude publishes your first figures.')) : null);
  steps.classList.add('share-steps');
  return steps;
}
