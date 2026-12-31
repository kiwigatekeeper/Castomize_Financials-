import type { Backup } from '../store/state';
import { openWithPassword, WrongPassword, type Published } from '../store/published';
import logoUrl from './assets/logo.png';
import { h } from './dom';

/** The door of the site once figures are published: the password opens them, on this device only. */
export function askPassword(root: HTMLElement, published: Published): Promise<Backup> {
  return new Promise((resolve) => {
    const input = h('input', {
      type: 'password', id: 'door-password', autocomplete: 'current-password', autocapitalize: 'characters', spellcheck: 'false', required: true, 'aria-describedby': 'door-said',
    });
    const stay = h('input', { type: 'checkbox' });
    const said = h('p', { id: 'door-said', class: 'door-said', role: 'alert' });
    const button = h('button', { class: 'button primary', type: 'submit' }, 'Open');
    const show = h('button', {
      class: 'button small ghost', type: 'button', 'aria-pressed': 'false',
      onclick: () => {
        const hidden = input.type === 'password';
        input.type = hidden ? 'text' : 'password';
        show.textContent = hidden ? 'Hide' : 'Show';
        show.setAttribute('aria-pressed', String(hidden));
        input.focus();
      },
    }, 'Show');
    const open = async (e: Event) => {
      e.preventDefault();
      if (!input.value.trim() || button.disabled) { input.focus(); return; }
      button.disabled = true;
      button.textContent = 'Opening…';
      said.textContent = '';
      try {
        resolve(await openWithPassword(published, input.value, stay.checked));
      } catch (err) {
        said.textContent = err instanceof WrongPassword ? 'This password does not open the figures. Check it and try again.' : (err as Error).message;
        button.disabled = false;
        button.textContent = 'Open';
        input.select();
      }
    };
    root.replaceChildren(h('main', { class: 'door' },
      h('form', { class: 'card door-card', onsubmit: (e: Event) => void open(e) },
        h('img', { src: logoUrl, alt: 'Castomize', width: 207, height: 30 }),
        h('h1', null, 'Financials'),
        h('p', null, 'These figures are private. Enter the password you were given to read them.'),
        // Password managers keep the password under this name.
        h('input', { type: 'text', autocomplete: 'username', value: 'Castomize Financials', class: 'visually-hidden', tabindex: '-1', 'aria-hidden': 'true', readonly: true }),
        h('label', { class: 'stack', for: 'door-password' }, 'Password'),
        h('div', { class: 'door-field' }, input, show),
        said,
        h('label', { class: 'toggle' }, stay, ' Stay signed in on this device'),
        button)));
    input.focus();
  });
}
