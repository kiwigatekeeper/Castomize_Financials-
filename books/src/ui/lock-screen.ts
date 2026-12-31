import { keyFrom } from '../store/lock';
import { openWithLink, WrongLink, type Published } from '../store/published';
import type { Backup } from '../store/state';
import logoUrl from './assets/logo.png';
import { h } from './dom';

/** Shown to someone who comes without the private link: it can be pasted here. */
export function askLink(root: HTMLElement, published: Published, wrong: boolean): Promise<Backup> {
  return new Promise((resolve) => {
    const said = h('p', { id: 'door-said', class: 'door-said', role: 'alert' }, wrong ? 'This link does not open the figures any more. Ask for the latest one.' : '');
    const input = h('input', { type: 'text', id: 'door-link', autocomplete: 'off', spellcheck: 'false', placeholder: 'https://…#open=…', 'aria-describedby': 'door-said' });
    const button = h('button', { class: 'button primary', type: 'submit' }, 'Open');
    const open = async (e: Event) => {
      e.preventDefault();
      if (!input.value.trim() || button.disabled) { input.focus(); return; }
      const key = keyFrom(input.value);
      if (!key) { said.textContent = 'This is not the whole link. Copy it again, up to its last letter.'; input.select(); return; }
      button.disabled = true;
      button.textContent = 'Opening…';
      said.textContent = '';
      try {
        resolve(await openWithLink(published, key));
      } catch (err) {
        said.textContent = err instanceof WrongLink ? 'This link does not open the figures. Ask for the latest one.' : (err as Error).message;
        button.disabled = false;
        button.textContent = 'Open';
        input.select();
      }
    };
    root.replaceChildren(h('main', { class: 'door' },
      h('form', { class: 'card door-card', onsubmit: (e: Event) => void open(e) },
        h('img', { src: logoUrl, alt: 'Castomize', width: 207, height: 30 }),
        h('h1', null, 'Financials'),
        h('p', null, 'These figures are private. Open them with the private link you were given: this device then remembers it.'),
        h('label', { class: 'stack', for: 'door-link' }, 'Or paste the link here'),
        h('div', { class: 'door-field' }, input),
        said,
        button)));
  });
}
