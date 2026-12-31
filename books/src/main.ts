import './ui/styles.css';
import { keyFrom } from './store/lock';
import { CannotLoad, findPublished, openRemembered, openWithLink, WrongLink } from './store/published';
import { app, boot, readOnly } from './ui/app';
import { destroyCharts, lockEdits, resizeCharts } from './ui/components';
import { h, toast } from './ui/dom';
import { loadFonts } from './ui/fonts';
import { start } from './ui/host';
import { words } from './ui/words';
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
import { canImport, importsScreen, tidyUp } from './ui/importing-parts';
import { askLink } from './ui/lock-screen';
import { billsScreen } from './ui/screens/bills';
import { MENU_ORDER, mountShell } from './ui/shell';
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
  { path: 'imports', label: canImport ? 'Import a file' : 'Document', screen: importsScreen },
  { path: 'bills', label: 'Bills & receipts', screen: billsScreen },
  { path: 'data', label: 'Data', screen: dataScreen },
  { path: 'report', label: 'Export PDF', screen: reportScreen },
  { path: 'metric', label: 'Figure', screen: metricScreen },
];

/** Pages that are never locked by the Edit switch: they hold settings, not figures. */
const ALWAYS_OPEN = new Set(['data', 'report', 'metric', 'custom', 'imports', 'bills']);

/** With published figures: pages whose buttons and boxes only change what is shown. */
const STILL_OPEN = new Set(['data', 'report', 'metric', 'custom', 'imports']);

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

let lastKey = '';
let rendering = 0;

async function render(): Promise<void> {
  const ticket = ++rendering;
  const { path, param } = currentRoute();
  const route = ROUTES.find((r) => r.path === path)!;
  const pageKey = `${path}/${param}`;
  const shell = mountShell(root, toggleEditing);
  const scrollY = window.scrollY;
  // Keep the cursor in the same box after a change redraws the page.
  const active = document.activeElement as HTMLElement | null;
  const focusKey = active && shell.main.contains(active) ? active.dataset.key ?? active.getAttribute('aria-label') : null;
  let content: HTMLElement;
  try {
    content = await route.screen(() => void render(), param);
  } catch (e) {
    console.error(e);
    content = h('section', { class: 'page' }, h('h1', null, 'Something went wrong'), h('p', { class: 'pre' }, (e as Error).message));
  }
  if (ticket !== rendering) return; // a newer click already took over
  // Published figures are for reading: the bills page, normally always open, is locked too.
  if (app.published ? !STILL_OPEN.has(path) : !app.editing && !ALWAYS_OPEN.has(path)) lockEdits(content);

  // Moving to another section: the menu highlight slides, and the page arrives from
  // the side its section sits on (right = further along the menu).
  const arriving = pageKey !== lastKey;
  const firstPaint = lastKey === '';
  const from = MENU_ORDER.indexOf(lastKey.split('/')[0] ?? '');
  const to = MENU_ORDER.indexOf(path);
  const dir = from !== -1 && to !== -1 && to < from ? 'back' : 'forward';
  lastKey = pageKey;

  const swap = () => {
    destroyCharts();
    if (arriving) window.scrollTo(0, 0);
    shell.main.replaceChildren(content);
    shell.update(path, route.label);
  };
  const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (arriving && !firstPaint && !calm && document.startViewTransition) {
    // Where the browser can, the old page fades away while the new one glides in.
    document.documentElement.dataset.dir = dir;
    document.startViewTransition(swap);
  } else {
    swap();
    if (arriving && !firstPaint && !calm) {
      shell.main.classList.remove('page-enter', 'from-left', 'from-right');
      void shell.main.offsetWidth;
      shell.main.classList.add('page-enter', dir === 'back' ? 'from-left' : 'from-right');
    }
  }
  if (!arriving) {
    window.scrollTo(0, scrollY);
    if (focusKey) {
      const again = [...shell.main.querySelectorAll<HTMLElement>('input, select')].find((el) => (el.dataset.key ?? el.getAttribute('aria-label')) === focusKey);
      again?.focus({ preventScroll: true });
    }
  }
}

// Typing over a figure: clicking into a number box selects it, so you can just type the new value.
document.addEventListener('focusin', (e) => {
  const t = e.target;
  if (t instanceof HTMLInputElement && t.classList.contains('num-input')) t.select();
});
// Charts are redrawn at the paper's size before printing.
window.addEventListener('beforeprint', resizeCharts);

window.addEventListener('hashchange', () => {
  // The private link opened in a tab that already shows the site: start again with it.
  if (/^#open=/i.test(location.hash)) location.reload(); else void render();
});
window.addEventListener('beforeunload', (e) => {
  if (app.dirty) { e.preventDefault(); e.returnValue = ''; }
});

/** Figures published with the site come first, opened by the private link. Without any, the page shows this browser's own. */
async function openFigures(fonts: Promise<unknown>): Promise<void> {
  // The key leaves the address at once, so it is not in a screenshot or read over a shoulder.
  const link = /^#open=/i.test(location.hash) ? keyFrom(location.hash) : null;
  if (/^#open=/i.test(location.hash)) history.replaceState(null, '', `${location.pathname}${location.search}#/home`);
  const published = await findPublished();
  if (!published) return;
  let figures = null;
  let wrong = false;
  if (link) try { figures = await openWithLink(published, link); } catch (e) { if (!(e instanceof WrongLink)) throw e; wrong = true; }
  figures ??= await openRemembered(published);
  if (!figures) await fonts;
  readOnly(figures ?? await askLink(root, published, wrong));
}

const unsavedPack = () => (app.dirty && app.state?.pack ? JSON.stringify(app.state.pack) : undefined);
start((kept) => {
  tidyUp();
  if (kept.hash) location.hash = kept.hash;
  const fonts = loadFonts();
  Promise.all([openFigures(fonts).then(boot), fonts])
    .then(() => {
      app.editing = kept.editing === true;
      if (kept.pack) { app.state.pack = JSON.parse(kept.pack) as typeof app.state.pack; app.dirty = true; }
      return render();
    })
    .catch((e) => { root.replaceChildren(h('div', { class: 'boot' }, h('p', null, e instanceof CannotLoad ? e.message : words.openFailed((e as Error).message)))); });
}, () => ({ hash: location.hash, editing: app.editing, pack: unsavedPack() }));
// The saved figures were replaced from outside this page: show them.
window.addEventListener('financials:reopen', () => void boot().then(() => { app.dirty = false; return render(); }));
