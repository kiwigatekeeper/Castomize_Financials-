import logoUrl from './assets/logo.png';
import { app } from './app';
import { h } from './dom';
import { storageBadge } from './host';
import { canImport } from './importing-parts';
import { searchBox, syncSearch } from './search';
import { words } from './words';

/**
 * The frame around every page: logo, search, menu, Edit switch. It is built once
 * and stays on screen; moving between sections only updates it (the highlight
 * slides, the right item lights up), so nothing flickers.
 * On a computer the menu runs down the right side of the page. On narrower
 * screens it is one button, also on the right, that opens the same menu.
 * Each main section has its own colour (its "tone"), used in the menu only; a
 * section with several pages drops them down underneath when it is clicked.
 */

/** Colours a section can take. The values are the tokens at the top of styles.css. */
type Tone = 'yellow' | 'blue' | 'orange' | 'pink' | 'lilac';

export interface NavItem { path: string; label: string; hint?: string }
export interface NavPage extends NavItem { tone: Tone }
export interface NavGroup { label: string; tone: Tone; items: NavItem[] }
export type NavEntry = NavPage | NavGroup;

export const NAV: NavEntry[] = [
  { path: 'home', label: 'Snapshot', tone: 'yellow' },
  {
    label: 'Statements', tone: 'blue', items: [
      { path: 'statements', label: 'Financial statements', hint: 'Income statement, balance sheet, cash flow' },
      { path: 'custom', label: 'My statements', hint: 'Your own figures side by side' },
    ],
  },
  {
    label: 'This year', tone: 'orange', items: [
      { path: 'ytd', label: 'Year to date', hint: 'Results so far this year' },
      { path: 'outlook', label: 'Outlook', hint: 'Next quarter and its assumptions' },
      { path: 'monthly', label: 'Monthly tracker', hint: 'Each month, actual against projection' },
    ],
  },
  { path: 'pipeline', label: 'Pipeline', tone: 'pink' },
  {
    label: 'Financials', tone: 'lilac', items: [
      ...(canImport ? [{ path: 'imports', label: 'Import a file', hint: 'Any Excel or CSV: bank statements, P&Ls, lists' }] : []),
      { path: 'bills', label: 'Bills & receipts', hint: 'What you bought, and the payment behind it' },
      { path: 'ledger', label: 'Ledger', hint: 'Journals and trial balance' },
      { path: 'health', label: 'Health check', hint: 'Every total checked again' },
      { path: 'data', label: 'Data & settings', hint: canImport ? 'Import, backups, settings' : 'Documents behind the figures, backups, settings' },
    ],
  },
];

const isGroup = (e: NavEntry): e is NavGroup => 'items' in e;
/** Every section in menu order (used to know whether a move goes right or left). */
export const MENU_ORDER: string[] = NAV.flatMap((e) => (isGroup(e) ? e.items.map((i) => i.path) : [e.path]));
const labelOf = (path: string) => NAV.flatMap((e): NavItem[] => (isGroup(e) ? e.items : [e])).find((i) => i.path === path)?.label;
const toneOf = (path: string): Tone => NAV.find((e) => (isGroup(e) ? e.items.some((i) => i.path === path) : e.path === path))?.tone ?? 'yellow';

export const longDay = (iso: string) => new Date(iso).toLocaleDateString('en-SG', { day: 'numeric', month: 'long', year: 'numeric' });
/** The label at the top for published figures: how fresh they are. */
const publishedBadge = (iso: string) => h('span', { class: 'local-badge', title: 'These figures are private and for reading only.' }, `Updated ${new Date(iso).toLocaleDateString('en-SG', { day: 'numeric', month: 'short', year: 'numeric' })}`);

interface Shell {
  nav: HTMLElement;
  main: HTMLElement;
  update(path: string, fallbackLabel: string): void;
}

let shell: Shell | null = null;

/** Wide enough for the menu to sit beside the page. The same width is used in styles.css. */
const SIDE_MENU = '(min-width: 1000px)';

export function closeMenus(): void {
  document.querySelectorAll<HTMLElement>('.nav-menu.open').forEach((m) => {
    m.classList.remove('open');
    m.querySelector('.nav-menu-button')?.setAttribute('aria-expanded', 'false');
  });
}

// ---------- the coloured sections (the same in the side menu and the phone menu) ----------

/** Opens or closes one section. The others stay as they are, so nothing jumps under the mouse. */
function setOpen(section: HTMLElement, open: boolean): void {
  section.classList.toggle('open', open);
  section.querySelector('.nav-head')!.setAttribute('aria-expanded', String(open));
  markHead(section);
}

/** While a section is closed, its header stands in for the current page inside it. */
function markHead(section: HTMLElement): void {
  const head = section.querySelector<HTMLElement>('button.nav-head');
  if (!head) return;
  const on = !section.classList.contains('open') && section.querySelector('a.active') !== null;
  head.classList.toggle('active', on);
  if (on) head.setAttribute('aria-current', 'true'); else head.removeAttribute('aria-current');
}

const pageLink = (item: NavItem, extra = '') => h('a', { class: `nav-item${extra}`, href: `#/${item.path}`, 'data-path': item.path, title: item.hint }, item.label);

function sections(idPrefix: string, onToggle: () => void): HTMLElement[] {
  return NAV.map((e, i) => {
    if (!isGroup(e)) return h('div', { class: 'nav-section', 'data-tone': e.tone }, pageLink(e, ' nav-head'));
    const id = `${idPrefix}-${i}`;
    const section = h('div', { class: 'nav-section', 'data-tone': e.tone },
      h('button', {
        class: 'nav-item nav-head', id: `${id}-head`, 'aria-expanded': 'false', 'aria-controls': id,
        onclick: () => { setOpen(section, !section.classList.contains('open')); onToggle(); },
      }, e.label, h('span', { class: 'chevron', 'aria-hidden': 'true' })),
      h('div', { class: 'nav-drop', id, role: 'group', 'aria-labelledby': `${id}-head` },
        h('div', { class: 'nav-drop-pages' }, e.items.map((item) => pageLink(item)))));
    return section;
  });
}

// ---------- phone menu ----------

function phoneMenu(): HTMLElement {
  const box = h('div', { class: 'nav-menu' },
    h('button', {
      class: 'nav-menu-button', 'aria-expanded': 'false', 'aria-controls': 'nav-menu-list',
      onclick: () => {
        const open = !box.classList.contains('open');
        box.classList.toggle('open', open);
        box.querySelector('.nav-menu-button')!.setAttribute('aria-expanded', String(open));
      },
    },
    h('span', { class: 'burger', 'aria-hidden': 'true' }, h('span'), h('span'), h('span')),
    h('span', { class: 'nav-menu-current' }),
    h('span', { class: 'chevron', 'aria-hidden': 'true' })),
    h('div', { id: 'nav-menu-list', class: 'nav-menu-list' }, sections('nav-phone', () => {})));
  return box;
}

// ---------- the sliding highlight ----------

let pillAt = '';

function movePill(nav: HTMLElement, animate: boolean): void {
  const links = nav.querySelector<HTMLElement>('.nav-links');
  const pill = nav.querySelector<HTMLElement>('.nav-indicator');
  if (!links || !pill || links.offsetParent === null) return; // the side menu is hidden on narrow screens
  const target = links.querySelector<HTMLElement>('button.nav-head.active') ?? links.querySelector<HTMLElement>('a.active');
  if (!target) { pill.style.opacity = '0'; pillAt = ''; return; }
  // Measured against the menu itself, because pages sit in the box of their section.
  const box = links.getBoundingClientRect();
  const r = target.getBoundingClientRect();
  // On a header it reaches 1px into the outline, so no sliver of the section's colour shows around it.
  const o = target.matches('.nav-head') ? 1 : 0;
  const at = [r.left - box.left - o, r.top - box.top - o, r.width + 2 * o, r.height + 2 * o].map((n) => `${n.toFixed(1)}px`);
  if (at.join() === pillAt) return; // already there, or on its way
  pillAt = at.join();
  pill.classList.toggle('still', !animate || pill.style.opacity !== '1');
  pill.style.transform = `translate(${at[0]}, ${at[1]})`;
  pill.style.width = at[2]!;
  pill.style.height = at[3]!;
  void pill.offsetWidth;
  pill.style.opacity = '1';
  pill.classList.remove('still');
}

// ---------- building and updating ----------

export function mountShell(root: HTMLElement, onToggleEdit: (button: HTMLElement) => void): Shell {
  if (shell) return shell;
  const exportButton = h('a', { class: 'button small export-button', href: '#/report' }, 'Export PDF');
  const masthead = h('header', { class: 'masthead' },
    h('a', { class: 'logo-sticker', href: '#/home', title: 'Back to the snapshot' }, h('img', { src: logoUrl, alt: 'Castomize', width: 207, height: 30 })),
    h('span', { class: 'app-name' }, 'Financials'),
    searchBox(),
    h('div', { class: 'masthead-end' },
      app.published ? publishedBadge(app.published) : storageBadge(),
      exportButton));

  const editSwitch = h('button', {
    class: 'switch', role: 'switch', 'aria-checked': 'false',
    onclick: (e: Event) => onToggleEdit(e.currentTarget as HTMLElement),
  }, h('span', { class: 'switch-track', 'aria-hidden': 'true' }, h('span', { class: 'switch-knob' })), h('span', { class: 'switch-label' }, 'Edit figures'));
  const unsaved = h('span', { class: 'unsaved', title: 'You have unsaved changes', hidden: true }, '● Unsaved changes');
  const band = h('div', { class: 'edit-band', role: 'status', hidden: true },
    h('div', { class: 'edit-band-inner' }, 'Edit mode: click a figure to change it. Costs are negative numbers. Every change is kept in History, under Financials, Data & settings.'));

  const links = h('div', { class: 'nav-links' },
    h('span', { class: 'nav-indicator still', 'aria-hidden': 'true' }),
    sections('nav-side', () => movePill(nav, true)));
  const nav: HTMLElement = h('nav', { class: 'topnav', 'aria-label': 'Main' },
    h('div', { class: 'topnav-inner' },
      links,
      phoneMenu(),
      unsaved,
      app.published ? null : editSwitch),
    band);

  const main = h('main');
  const footer = h('footer', { class: 'footer' }, app.published ? `Figures updated on ${longDay(app.published)}. They are private: only people with the password can open them.` : words.footer);
  root.replaceChildren(masthead, h('div', { class: 'layout' }, nav, main), footer);

  /** Puts the highlight on the current page, and tells sticky bars how much room the menu takes at the top. */
  const place = (animate: boolean) => {
    const beside = window.matchMedia(SIDE_MENU).matches;
    document.documentElement.style.setProperty('--nav-h', beside ? '0px' : `${nav.offsetHeight}px`);
    movePill(nav, animate);
  };

  let lastPath = '';
  const update = (path: string, fallbackLabel: string) => {
    // Menu: the current page lights up, in the side menu and in the phone menu.
    nav.querySelectorAll<HTMLElement>('a.nav-item').forEach((a) => {
      const on = a.dataset.path === path;
      a.classList.toggle('active', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    nav.querySelectorAll<HTMLElement>('.nav-section').forEach((section) => {
      // Arriving on a page opens its section. A redraw of the same page leaves the menu as it was.
      if (path !== lastPath && section.querySelector('.nav-drop a.active')) setOpen(section, true);
      markHead(section);
    });
    nav.querySelector('.nav-menu-current')!.textContent = labelOf(path) ?? fallbackLabel;
    const phoneButton = nav.querySelector<HTMLElement>('.nav-menu-button')!;
    phoneButton.setAttribute('aria-label', `Menu, current section: ${labelOf(path) ?? fallbackLabel}`);
    phoneButton.dataset.tone = toneOf(path);
    exportButton.classList.toggle('primary', path === 'report');

    // Edit switch, its band, and the unsaved marker.
    editSwitch.classList.toggle('on', app.editing);
    editSwitch.setAttribute('aria-checked', String(app.editing));
    editSwitch.title = app.editing ? 'Turn off to lock every figure' : 'Turn on to change figures';
    band.hidden = !app.editing;
    unsaved.hidden = !app.dirty;
    syncSearch();

    place(lastPath !== '' && lastPath !== path);
    lastPath = path;
  };

  // Keep the highlight in place when the window changes size.
  let frame = 0;
  window.addEventListener('resize', () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => place(false)); });
  // A section opening or closing pushes the ones below it: the highlight follows.
  new ResizeObserver(() => movePill(nav, false)).observe(links);
  // Choosing a page, tapping elsewhere or pressing Escape closes any open list.
  window.addEventListener('hashchange', closeMenus);
  document.addEventListener('click', (e) => { if (!(e.target as HTMLElement).closest('.nav-menu')) closeMenus(); });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const open = document.querySelector<HTMLElement>('.nav-menu.open');
    if (!open) return;
    closeMenus();
    open.querySelector<HTMLElement>('button')?.focus();
  });

  shell = { nav, main, update };
  return shell;
}
