import './ui/styles.css';
import logoUrl from './ui/assets/logo.png';
import { app, boot } from './ui/app';
import { destroyCharts, lockEdits, resizeCharts } from './ui/components';
import { clear, h, toast } from './ui/dom';
import { loadFonts } from './ui/fonts';
import { dataScreen } from './ui/screens/data';
import { healthScreen } from './ui/screens/health';
import { homeScreen } from './ui/screens/home';
import { ledgerScreen } from './ui/screens/ledger';
import { monthlyScreen } from './ui/screens/monthly';
import { outlookScreen } from './ui/screens/outlook';
import { pipelineScreen } from './ui/screens/pipeline';
import { reportScreen } from './ui/screens/report';
import { metricScreen } from './ui/screens/metric';
import { customScreen } from './ui/screens/custom';
import { searchBox } from './ui/search';
import { statementsScreen } from './ui/screens/statements';
import { ytdScreen } from './ui/screens/ytd';

const ROUTES: { path: string; label: string; screen: (rerender: () => void, param: string) => HTMLElement | Promise<HTMLElement> }[] = [
  { path: 'home', label: 'Snapshot', screen: () => homeScreen() },
  { path: 'statements', label: 'Statements', screen: statementsScreen },
  { path: 'custom', label: 'My statements', screen: customScreen },
  { path: 'ytd', label: 'Year to date', screen: ytdScreen },
  { path: 'outlook', label: 'Outlook', screen: outlookScreen },
  { path: 'monthly', label: 'Monthly', screen: monthlyScreen },
  { path: 'pipeline', label: 'Pipeline', screen: pipelineScreen },
  { path: 'ledger', label: 'Ledger', screen: ledgerScreen },
  { path: 'health', label: 'Health', screen: () => healthScreen() },
  { path: 'data', label: 'Data', screen: dataScreen },
  { path: 'report', label: 'Export PDF', screen: reportScreen },
  { path: 'metric', label: 'Figure', screen: metricScreen },
];

/** Sections in the menu (the PDF report and single figures are opened from the top bar). */
const MENU = ROUTES.filter((r) => r.path !== 'report' && r.path !== 'metric');

/** Pages that are never locked by the Edit switch: they hold settings, not figures. */
const ALWAYS_OPEN = new Set(['data', 'report', 'metric', 'custom']);

const root = document.getElementById('app')!;

/** "#/metric/revenue" → path "metric", param "revenue". Unknown pages open the snapshot. */
function currentRoute(): { path: string; param: string } {
  const [path = '', ...rest] = location.hash.replace(/^#\/?/, '').split('/');
  const param = decodeURIComponent(rest.join('/'));
  return ROUTES.some((r) => r.path === path) ? { path, param } : { path: 'home', param: '' };
}

/**
 * On phones and small tablets the menu bar does not fit, so it becomes one button
 * showing the current section; tapping it opens the full list.
 */
function phoneMenu(path: string, currentLabel: string): HTMLElement {
  return h('div', { class: 'nav-menu' },
    h('button', {
      class: 'nav-menu-button', 'aria-expanded': 'false', 'aria-controls': 'nav-menu-list', 'aria-label': `Menu, current section: ${currentLabel}`,
      onclick: (e: Event) => {
        const button = e.currentTarget as HTMLElement;
        const open = !button.parentElement!.classList.contains('open');
        button.parentElement!.classList.toggle('open', open);
        button.setAttribute('aria-expanded', String(open));
      },
    },
    h('span', { class: 'burger', 'aria-hidden': 'true' }, h('span'), h('span'), h('span')),
    h('span', { class: 'nav-menu-current' }, currentLabel),
    h('span', { class: 'chevron', 'aria-hidden': 'true' })),
    h('ul', { id: 'nav-menu-list', class: 'nav-menu-list' }, MENU.map((r) => h('li', null,
      h('a', { href: `#/${r.path}`, class: r.path === path ? 'active' : '', 'aria-current': r.path === path ? 'page' : undefined }, r.label)))));
}

function closePhoneMenu(): void {
  document.querySelectorAll('.nav-menu.open').forEach((m) => {
    m.classList.remove('open');
    m.querySelector('.nav-menu-button')?.setAttribute('aria-expanded', 'false');
  });
}
// Tapping anywhere else, or pressing Escape, closes the phone menu.
document.addEventListener('click', (e) => { if (!(e.target as HTMLElement).closest('.nav-menu')) closePhoneMenu(); });
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !document.querySelector('.nav-menu.open')) return;
  closePhoneMenu();
  document.querySelector<HTMLElement>('.nav-menu-button')?.focus();
});

/** Where the menu highlight was last drawn, so the next one can slide from there. */
let pill: { x: number; y: number; w: number; h: number } | null = null;

/** Draws the yellow highlight behind the current section and slides it from the previous one. */
function slidePill(nav: HTMLElement): void {
  const links = nav.querySelector<HTMLElement>('.nav-links');
  if (!links || links.offsetParent === null) return; // the bar is hidden on phones
  const indicator = h('span', { class: 'nav-indicator still', 'aria-hidden': 'true' });
  links.prepend(indicator);
  const active = links.querySelector<HTMLElement>('a.active');
  const target = active ? { x: active.offsetLeft, y: active.offsetTop, w: active.offsetWidth, h: active.offsetHeight } : null;
  const put = (r: typeof pill) => {
    if (!r) return;
    indicator.style.transform = `translate(${r.x}px, ${r.y}px)`;
    indicator.style.width = `${r.w}px`;
    indicator.style.height = `${r.h}px`;
  };
  put(pill ?? target);
  indicator.style.opacity = pill || target ? '1' : '0';
  void indicator.offsetWidth; // start from the old place before moving
  indicator.classList.remove('still');
  if (target) put(target);
  else indicator.style.opacity = '0'; // pages outside the menu (a figure, the PDF) have no highlight
  pill = target ?? pill;
}

function toggleEditing(button: HTMLElement): void {
  if (app.editing && app.dirty) {
    toast('Save or discard your changes first (the yellow bar at the top of the page).', 'error');
    return;
  }
  // Slide the knob first, then redraw the page in the new mode.
  button.classList.toggle('on');
  button.setAttribute('aria-checked', String(!app.editing));
  setTimeout(() => { app.editing = !app.editing; void render(); }, 170);
}

async function render(): Promise<void> {
  const { path, param } = currentRoute();
  const route = ROUTES.find((r) => r.path === path)!;
  const pageKey = `${path}/${param}`;
  const scrollY = window.scrollY;
  // Keep the cursor in the same box after a change redraws the page.
  const active = document.activeElement as HTMLElement | null;
  const focusKey = active?.dataset.key ?? active?.getAttribute('aria-label') ?? null;
  destroyCharts();
  let content: HTMLElement;
  try {
    content = await route.screen(() => void render(), param);
  } catch (e) {
    console.error(e);
    content = h('section', { class: 'page' }, h('h1', null, 'Something went wrong'), h('p', { class: 'pre' }, (e as Error).message));
  }

  const masthead = h('header', { class: 'masthead' },
    h('a', { class: 'logo-sticker', href: '#/home', title: 'Back to the snapshot' }, h('img', { src: logoUrl, alt: 'Castomize', width: 207, height: 30 })),
    h('span', { class: 'app-name' }, 'Books'),
    searchBox(),
    h('div', { class: 'masthead-end' },
      h('span', { class: 'local-badge', title: 'Your data is stored only in this browser and never sent anywhere.' }, 'Only on this computer'),
      h('a', { class: `button small ${path === 'report' ? 'primary' : ''}`, href: '#/report' }, 'Export PDF')));

  const editSwitch = h('button', {
    class: `switch ${app.editing ? 'on' : ''}`, role: 'switch', 'aria-checked': String(app.editing),
    title: app.editing ? 'Turn off to lock every figure' : 'Turn on to change figures',
    onclick: (e: Event) => toggleEditing(e.currentTarget as HTMLElement),
  }, h('span', { class: 'switch-track', 'aria-hidden': 'true' }, h('span', { class: 'switch-knob' })), h('span', { class: 'switch-label' }, 'Edit figures'));

  const nav = h('nav', { class: `topnav ${app.editing ? 'is-editing' : ''}`, 'aria-label': 'Main' },
    h('div', { class: 'topnav-inner' },
      h('div', { class: 'nav-links' }, MENU.map((r) =>
        h('a', { href: `#/${r.path}`, class: r.path === path ? 'active' : '', 'aria-current': r.path === path ? 'page' : undefined }, r.label))),
      phoneMenu(path, route.label),
      app.dirty ? h('span', { class: 'unsaved', title: 'You have unsaved changes' }, '● Unsaved changes') : null,
      editSwitch),
    app.editing ? h('div', { class: 'edit-band', role: 'status' },
      h('div', { class: 'edit-band-inner' }, 'Edit mode: click a figure to change it. Costs are negative numbers. Every change is kept in History, on the Data page.')) : null);

  // Moving to another section: the yellow highlight slides along the menu, and the page
  // slides in from the side the section sits on (right = further along the menu).
  const arriving = pageKey !== root.dataset.lastPath;
  const firstPaint = !root.dataset.lastPath;
  const from = MENU.findIndex((r) => r.path === root.dataset.lastPath?.split('/')[0]);
  const to = MENU.findIndex((r) => r.path === path);
  const dir = from !== -1 && to !== -1 && to < from ? 'back' : 'forward';
  const main = h('main', null, content);
  if (!app.editing && !ALWAYS_OPEN.has(path)) lockEdits(main);
  const footer = h('footer', { class: 'footer' }, 'Books keeps your figures in this browser only. Download a backup in Data.');

  const swap = () => {
    clear(root);
    root.append(masthead, nav, main, footer);
    document.documentElement.style.setProperty('--nav-h', `${nav.offsetHeight}px`);
    slidePill(nav);
    nav.querySelector('a.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (arriving && !firstPaint && !calm && document.startViewTransition) {
    // Where the browser can, the old page slides out while the new one slides in.
    document.documentElement.dataset.dir = dir;
    document.startViewTransition(swap);
  } else {
    if (arriving && !firstPaint) main.classList.add('page-enter', dir === 'back' ? 'from-left' : 'from-right');
    swap();
  }
  if (!arriving) {
    window.scrollTo(0, scrollY);
    if (focusKey) {
      const again = [...main.querySelectorAll<HTMLElement>('input, select')].find((el) => (el.dataset.key ?? el.getAttribute('aria-label')) === focusKey);
      again?.focus({ preventScroll: true });
    }
  }
  root.dataset.lastPath = pageKey;
}

// Typing over a figure: clicking into a number box selects it, so you can just type the new value.
document.addEventListener('focusin', (e) => {
  const t = e.target;
  if (t instanceof HTMLInputElement && t.classList.contains('num-input')) t.select();
});
// Charts are redrawn at the paper's size before printing.
window.addEventListener('beforeprint', resizeCharts);

window.addEventListener('hashchange', () => { window.scrollTo(0, 0); void render(); });
window.addEventListener('beforeunload', (e) => {
  if (app.dirty) { e.preventDefault(); e.returnValue = ''; }
});

Promise.all([boot(), loadFonts()])
  .then(render)
  .catch((e) => {
    root.textContent = `Could not open the local database: ${(e as Error).message}. Private browsing windows sometimes block it.`;
  });
