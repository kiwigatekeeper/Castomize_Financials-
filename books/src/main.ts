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

const ROUTES: { path: string; label: string; emoji: string; screen: (rerender: () => void, param: string) => HTMLElement | Promise<HTMLElement> }[] = [
  { path: 'home', label: 'Snapshot', emoji: '📊', screen: () => homeScreen() },
  { path: 'statements', label: 'Statements', emoji: '📚', screen: statementsScreen },
  { path: 'custom', label: 'My statements', emoji: '🧩', screen: customScreen },
  { path: 'ytd', label: 'Year to date', emoji: '📅', screen: ytdScreen },
  { path: 'outlook', label: 'Outlook', emoji: '🔭', screen: outlookScreen },
  { path: 'monthly', label: 'Monthly', emoji: '🗓️', screen: monthlyScreen },
  { path: 'pipeline', label: 'Pipeline', emoji: '🤝', screen: pipelineScreen },
  { path: 'ledger', label: 'Ledger', emoji: '📒', screen: ledgerScreen },
  { path: 'health', label: 'Health', emoji: '🩺', screen: () => healthScreen() },
  { path: 'data', label: 'Data', emoji: '💾', screen: dataScreen },
  { path: 'report', label: 'Export PDF', emoji: '📄', screen: reportScreen },
  { path: 'metric', label: 'Figure', emoji: '🔎', screen: metricScreen },
];

/** Sections in the menu (the PDF report and single figures are opened from the top bar). */
const MENU = ROUTES.filter((r) => r.path !== 'report' && r.path !== 'metric');

/** Pages that are never locked by the Edit switch: they hold settings, not figures. */
const ALWAYS_OPEN = new Set(['data', 'report', 'metric', 'custom']);

const HAS_EMOJI = /\p{Extended_Pictographic}/u;

const root = document.getElementById('app')!;

/** "#/metric/revenue" → path "metric", param "revenue". Unknown pages open the snapshot. */
function currentRoute(): { path: string; param: string } {
  const [path = '', ...rest] = location.hash.replace(/^#\/?/, '').split('/');
  const param = decodeURIComponent(rest.join('/'));
  return ROUTES.some((r) => r.path === path) ? { path, param } : { path: 'home', param: '' };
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
  // Each page title gets its section's emoji, unless it already has one.
  const title = content.querySelector('.page-header h1');
  if (title && !HAS_EMOJI.test(title.textContent ?? '')) title.prepend(h('span', { class: 'h1-emoji', 'aria-hidden': 'true' }, route.emoji));

  const masthead = h('header', { class: 'masthead' },
    h('a', { class: 'logo-sticker', href: '#/home', title: 'Back to the snapshot' }, h('img', { src: logoUrl, alt: 'Castomize', width: 207, height: 30 })),
    h('span', { class: 'app-name' }, 'Books'),
    searchBox(),
    h('div', { class: 'masthead-end' },
      h('span', { class: 'local-badge', title: 'Your data is stored only in this browser and never sent anywhere.' }, '🔒 Only on this computer'),
      h('a', { class: `button small ${path === 'report' ? 'primary' : ''}`, href: '#/report' }, '📄 Export PDF')));

  const editSwitch = h('button', {
    class: `switch ${app.editing ? 'on' : ''}`, role: 'switch', 'aria-checked': String(app.editing),
    title: app.editing ? 'Turn off to lock every figure' : 'Turn on to change figures',
    onclick: (e: Event) => toggleEditing(e.currentTarget as HTMLElement),
  }, h('span', { class: 'switch-track', 'aria-hidden': 'true' }, h('span', { class: 'switch-knob' })), h('span', { class: 'switch-label' }, 'Edit figures'));

  const nav = h('nav', { class: `topnav ${app.editing ? 'is-editing' : ''}`, 'aria-label': 'Main' },
    h('div', { class: 'topnav-inner' },
      h('div', { class: 'nav-links' }, MENU.map((r) =>
        h('a', { href: `#/${r.path}`, class: r.path === path ? 'active' : '', 'aria-current': r.path === path ? 'page' : undefined }, r.label))),
      app.dirty ? h('span', { class: 'unsaved', title: 'You have unsaved changes' }, '● Unsaved changes') : null,
      editSwitch),
    app.editing ? h('div', { class: 'edit-band', role: 'status' },
      h('div', { class: 'edit-band-inner' }, '✏️ Edit mode: click a figure to change it. Costs are negative numbers. Every change is kept in History, on the Data page.')) : null);

  // A short glide only when you arrive on another section, not when the same page refreshes after an edit.
  const arriving = pageKey !== root.dataset.lastPath;
  const main = h('main', { class: arriving ? 'page-enter' : '' }, content);
  if (!app.editing && !ALWAYS_OPEN.has(path)) lockEdits(main);
  clear(root);
  root.append(masthead, nav, main, h('footer', { class: 'footer' }, 'Books keeps your figures in this browser only. Download a backup in Data.'));
  document.documentElement.style.setProperty('--nav-h', `${nav.offsetHeight}px`);
  nav.querySelector('a.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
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
