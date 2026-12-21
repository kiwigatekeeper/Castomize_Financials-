import './ui/styles.css';
import { app, boot, companyName } from './ui/app';
import { destroyCharts } from './ui/components';
import { clear, h } from './ui/dom';
import { dataScreen } from './ui/screens/data';
import { healthScreen } from './ui/screens/health';
import { homeScreen } from './ui/screens/home';
import { ledgerScreen } from './ui/screens/ledger';
import { monthlyScreen } from './ui/screens/monthly';
import { outlookScreen } from './ui/screens/outlook';
import { pipelineScreen } from './ui/screens/pipeline';
import { statementsScreen } from './ui/screens/statements';
import { ytdScreen } from './ui/screens/ytd';

const ROUTES: { path: string; label: string; screen: (rerender: () => void) => HTMLElement | Promise<HTMLElement> }[] = [
  { path: 'home', label: 'Snapshot', screen: () => homeScreen() },
  { path: 'statements', label: 'Statements', screen: statementsScreen },
  { path: 'ytd', label: 'Year to date', screen: () => ytdScreen() },
  { path: 'outlook', label: 'Outlook', screen: outlookScreen },
  { path: 'monthly', label: 'Monthly', screen: monthlyScreen },
  { path: 'pipeline', label: 'Pipeline', screen: pipelineScreen },
  { path: 'ledger', label: 'Ledger', screen: ledgerScreen },
  { path: 'health', label: 'Health', screen: () => healthScreen() },
  { path: 'data', label: 'Data', screen: dataScreen },
];

const root = document.getElementById('app')!;

function currentPath(): string {
  const p = location.hash.replace(/^#\/?/, '');
  return ROUTES.some((r) => r.path === p) ? p : 'home';
}

async function render(): Promise<void> {
  const path = currentPath();
  const route = ROUTES.find((r) => r.path === path)!;
  const scrollY = window.scrollY;
  destroyCharts();
  let content: HTMLElement;
  try {
    content = await route.screen(() => void render());
  } catch (e) {
    console.error(e);
    content = h('section', { class: 'page' }, h('h1', null, 'Something went wrong'), h('p', { class: 'pre' }, (e as Error).message));
  }
  const nav = h('nav', { class: 'topnav', 'aria-label': 'Main' },
    h('a', { class: 'brand', href: '#/home' }, h('span', { class: 'brand-mark', 'aria-hidden': 'true' }, 'B'), h('span', null, 'Books'), h('span', { class: 'brand-org' }, companyName())),
    h('div', { class: 'nav-links' }, ROUTES.map((r) =>
      h('a', { href: `#/${r.path}`, class: r.path === path ? 'active' : '', 'aria-current': r.path === path ? 'page' : undefined }, r.label))),
    app.dirty ? h('span', { class: 'unsaved', title: 'You have unsaved changes' }, '● unsaved') : null,
    h('span', { class: 'local-badge', title: 'Your data is stored only in this browser and never sent anywhere.' }, '🔒 Only on this computer'));
  clear(root);
  root.append(nav, h('main', null, content), h('footer', { class: 'footer' }, 'Books keeps your figures in this browser only. Download a backup in Data.'));
  if (path === (root.dataset.lastPath ?? path)) window.scrollTo(0, scrollY);
  root.dataset.lastPath = path;
}

window.addEventListener('hashchange', () => { window.scrollTo(0, 0); void render(); });
window.addEventListener('beforeunload', (e) => {
  if (app.dirty) { e.preventDefault(); e.returnValue = ''; }
});

boot()
  .then(render)
  .catch((e) => {
    root.textContent = `Could not open the local database: ${(e as Error).message}. Private browsing windows sometimes block it.`;
  });
