import logoUrl from './assets/logo.png';
import { app } from './app';
import { h } from './dom';
import { searchBox, syncSearch } from './search';

/**
 * The frame around every page: logo, search, menu, Edit switch. It is built once
 * and stays on screen; moving between sections only updates it (the highlight
 * slides, the right item lights up), so nothing flickers.
 */

export interface NavItem { path: string; label: string; hint?: string }
export interface NavGroup { label: string; items: NavItem[] }
export type NavEntry = NavItem | NavGroup;

export const NAV: NavEntry[] = [
  { path: 'home', label: 'Snapshot' },
  {
    label: 'Statements', items: [
      { path: 'statements', label: 'Financial statements', hint: 'Income statement, balance sheet, cash flow' },
      { path: 'custom', label: 'My statements', hint: 'Your own figures side by side' },
    ],
  },
  {
    label: 'This year', items: [
      { path: 'ytd', label: 'Year to date', hint: 'Results so far this year' },
      { path: 'outlook', label: 'Outlook', hint: 'Next quarter and its assumptions' },
      { path: 'monthly', label: 'Monthly tracker', hint: 'Each month, actual against projection' },
    ],
  },
  { path: 'pipeline', label: 'Pipeline' },
  {
    label: 'Books', items: [
      { path: 'imports', label: 'Import a file', hint: 'Any Excel or CSV: bank statements, P&Ls, lists' },
      { path: 'ledger', label: 'Ledger', hint: 'Journals and trial balance' },
      { path: 'health', label: 'Health check', hint: 'Every total checked again' },
      { path: 'data', label: 'Data & settings', hint: 'Import, backups, settings' },
    ],
  },
];

const isGroup = (e: NavEntry): e is NavGroup => 'items' in e;
/** Every section in menu order (used to know whether a move goes right or left). */
export const MENU_ORDER: string[] = NAV.flatMap((e) => (isGroup(e) ? e.items.map((i) => i.path) : [e.path]));
const labelOf = (path: string) => NAV.flatMap((e) => (isGroup(e) ? e.items : [e])).find((i) => i.path === path)?.label;

interface Shell {
  nav: HTMLElement;
  main: HTMLElement;
  update(path: string, fallbackLabel: string): void;
}

let shell: Shell | null = null;

// ---------- drop-down groups ----------

let closeTimer: number | undefined;

function setOpen(group: HTMLElement, open: boolean): void {
  if (open) document.querySelectorAll<HTMLElement>('.nav-group.open').forEach((g) => { if (g !== group) setOpen(g, false); });
  group.classList.toggle('open', open);
  group.querySelector('.nav-group-button')?.setAttribute('aria-expanded', String(open));
}

export function closeMenus(): void {
  document.querySelectorAll<HTMLElement>('.nav-group.open').forEach((g) => setOpen(g, false));
  document.querySelectorAll<HTMLElement>('.nav-menu.open').forEach((m) => {
    m.classList.remove('open');
    m.querySelector('.nav-menu-button')?.setAttribute('aria-expanded', 'false');
  });
}

function groupView(g: NavGroup, i: number): HTMLElement {
  const id = `nav-drop-${i}`;
  let openedByHover = 0;
  const group = h('div', { class: 'nav-group', 'data-paths': g.items.map((x) => x.path).join(' ') },
    h('button', {
      class: 'nav-item nav-group-button', 'aria-expanded': 'false', 'aria-haspopup': 'true', 'aria-controls': id,
      onclick: () => {
        const open = group.classList.contains('open');
        // A click right after the mouse opened it keeps it open instead of closing it again.
        setOpen(group, !open || Date.now() - openedByHover < 450);
      },
      onkeydown: (e: Event) => {
        if ((e as KeyboardEvent).key === 'ArrowDown') { e.preventDefault(); setOpen(group, true); group.querySelector<HTMLElement>('.nav-drop-item')?.focus(); }
      },
    }, g.label, h('span', { class: 'chevron', 'aria-hidden': 'true' })),
    h('div', { class: 'nav-dropdown', id, role: 'menu' },
      g.items.map((item) => h('a', {
        class: 'nav-drop-item', role: 'menuitem', href: `#/${item.path}`, 'data-path': item.path,
        onkeydown: (e: Event) => {
          const k = (e as KeyboardEvent).key;
          if (k !== 'ArrowDown' && k !== 'ArrowUp') return;
          e.preventDefault();
          const all = [...group.querySelectorAll<HTMLElement>('.nav-drop-item')];
          const at = all.indexOf(e.currentTarget as HTMLElement);
          all[(at + (k === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus();
        },
      }, h('span', { class: 'nav-drop-label' }, item.label), item.hint ? h('span', { class: 'nav-drop-hint' }, item.hint) : null))));
  // With a mouse, the list opens on hover and closes shortly after the pointer leaves.
  group.addEventListener('pointerenter', (e) => {
    if (e.pointerType !== 'mouse') return;
    window.clearTimeout(closeTimer);
    if (!group.classList.contains('open')) { setOpen(group, true); openedByHover = Date.now(); }
  });
  group.addEventListener('pointerleave', (e) => {
    if (e.pointerType !== 'mouse') return;
    closeTimer = window.setTimeout(() => setOpen(group, false), 220);
  });
  return group;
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
    h('ul', { id: 'nav-menu-list', class: 'nav-menu-list' },
      NAV.flatMap((e) => (isGroup(e)
        ? [h('li', { class: 'nav-menu-heading', role: 'presentation' }, e.label), ...e.items.map((i) => h('li', null, h('a', { href: `#/${i.path}`, 'data-path': i.path, class: 'nav-menu-sub' }, i.label)))]
        : [h('li', null, h('a', { href: `#/${e.path}`, 'data-path': e.path }, e.label))]))));
  return box;
}

// ---------- the sliding highlight ----------

function movePill(nav: HTMLElement, animate: boolean): void {
  const links = nav.querySelector<HTMLElement>('.nav-links');
  const pill = nav.querySelector<HTMLElement>('.nav-indicator');
  if (!links || !pill || links.offsetParent === null) return; // the bar is hidden on phones
  const target = links.querySelector<HTMLElement>('.nav-item.active');
  if (!target) { pill.style.opacity = '0'; return; }
  // Measured against the menu itself, because items inside a group sit in their own box.
  const box = links.getBoundingClientRect();
  const r = target.getBoundingClientRect();
  pill.classList.toggle('still', !animate || pill.style.opacity !== '1');
  pill.style.transform = `translate(${r.left - box.left}px, ${r.top - box.top}px)`;
  pill.style.width = `${r.width}px`;
  pill.style.height = `${r.height}px`;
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
    h('span', { class: 'app-name' }, 'Books'),
    searchBox(),
    h('div', { class: 'masthead-end' },
      h('span', { class: 'local-badge', title: 'Your figures are stored only in this browser. A PDF or photo is sent to Claude only when you press Send to Claude.' }, 'Only on this computer'),
      exportButton));

  const editSwitch = h('button', {
    class: 'switch', role: 'switch', 'aria-checked': 'false',
    onclick: (e: Event) => onToggleEdit(e.currentTarget as HTMLElement),
  }, h('span', { class: 'switch-track', 'aria-hidden': 'true' }, h('span', { class: 'switch-knob' })), h('span', { class: 'switch-label' }, 'Edit figures'));
  const unsaved = h('span', { class: 'unsaved', title: 'You have unsaved changes', hidden: true }, '● Unsaved changes');
  const band = h('div', { class: 'edit-band', role: 'status', hidden: true },
    h('div', { class: 'edit-band-inner' }, 'Edit mode: click a figure to change it. Costs are negative numbers. Every change is kept in History, under Books, Data & settings.'));

  const nav = h('nav', { class: 'topnav', 'aria-label': 'Main' },
    h('div', { class: 'topnav-inner' },
      h('div', { class: 'nav-links' },
        h('span', { class: 'nav-indicator still', 'aria-hidden': 'true' }),
        NAV.map((e, i) => (isGroup(e) ? groupView(e, i) : h('a', { class: 'nav-item', href: `#/${e.path}`, 'data-path': e.path }, e.label)))),
      phoneMenu(),
      unsaved,
      editSwitch),
    band);

  const main = h('main');
  const footer = h('footer', { class: 'footer' }, 'Books keeps your figures in this browser only. Download a backup in Books, Data & settings.');
  root.replaceChildren(masthead, nav, main, footer);

  let lastPath = '';
  const update = (path: string, fallbackLabel: string) => {
    // Menu: the item (or group) holding the current section lights up.
    nav.querySelectorAll<HTMLElement>('.nav-links > .nav-item, .nav-group').forEach((el) => {
      const on = el.matches('.nav-group') ? (el.dataset.paths ?? '').split(' ').includes(path) : el.dataset.path === path;
      const item = el.matches('.nav-group') ? el.querySelector<HTMLElement>('.nav-group-button')! : el;
      item.classList.toggle('active', on);
      if (el.matches('a')) { if (on) el.setAttribute('aria-current', 'page'); else el.removeAttribute('aria-current'); }
    });
    nav.querySelectorAll<HTMLElement>('.nav-drop-item, .nav-menu-list a').forEach((a) => {
      const on = a.dataset.path === path;
      a.classList.toggle('active', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    nav.querySelector('.nav-menu-current')!.textContent = labelOf(path) ?? fallbackLabel;
    nav.querySelector('.nav-menu-button')!.setAttribute('aria-label', `Menu, current section: ${labelOf(path) ?? fallbackLabel}`);
    exportButton.classList.toggle('primary', path === 'report');

    // Edit switch, its band, and the unsaved marker.
    editSwitch.classList.toggle('on', app.editing);
    editSwitch.setAttribute('aria-checked', String(app.editing));
    editSwitch.title = app.editing ? 'Turn off to lock every figure' : 'Turn on to change figures';
    band.hidden = !app.editing;
    unsaved.hidden = !app.dirty;
    syncSearch();

    document.documentElement.style.setProperty('--nav-h', `${nav.offsetHeight}px`);
    movePill(nav, lastPath !== '' && lastPath !== path);
    lastPath = path;
  };

  // Keep the highlight in place when the window changes size.
  let frame = 0;
  window.addEventListener('resize', () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => movePill(nav, false)); });
  // Choosing a section, tapping elsewhere or pressing Escape closes any open list.
  window.addEventListener('hashchange', closeMenus);
  document.addEventListener('click', (e) => { if (!(e.target as HTMLElement).closest('.nav-group, .nav-menu')) closeMenus(); });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const open = document.querySelector<HTMLElement>('.nav-group.open, .nav-menu.open');
    if (!open) return;
    closeMenus();
    open.querySelector<HTMLElement>('button')?.focus();
  });

  shell = { nav, main, update };
  return shell;
}
