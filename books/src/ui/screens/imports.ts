import type { ColumnRole, Dataset, TableDataset, TransactionsDataset } from '../../domain/datasets';
import { Money } from '../../domain/money';
import { cellText, readTable, readTransactions, type Grid } from '../../import/any';
import { byCategory, monthly, NO_CATEGORY, totals } from '../../reporting/datasets';
import { CURRENCIES, fmtMoney, inCurrency } from '../../reporting/format';
import { monthLabel } from '../../reporting/management';
import { app, companyName, persist } from '../app';
import { card, chart, emptyState, kpi, note, page, palette, toNumber } from '../components';
import { fmtMetric } from './metric';
import { clear, h, toast } from '../dom';
import { confirmBox } from '../host';
import {
  billQueue, claudeQueue, commit, placeDraftOf, placeQueue, queue, reguess, sendToClaude, takeFiles, timesIn, worthPlacing, type ClaudeJob, type Pending, type PlaceDraft,
} from '../importing';
import { checkBills } from './bills';
import { CLAUDE_TYPES, usageText } from '../../import/claude';
import { readPdfHere, typeItIn } from '../reading-here';
import { claudeSettings, maskKey } from '../../store/claude-settings';
import { reader, readerLabel, readerName, readers } from '../../store/reader';
import { freeAiCard } from '../free-ai-card';
import { words } from '../words';
import { fillProblem } from '../../reporting/fill';
import { fillCard, fillScreen, matchWhenOpened } from './fill';
import { placeScreen } from './place';

/**
 * "Import a file": bring in any Excel, CSV or PDF file, read here in the browser,
 * or any document read by an AI when one is connected. The app guesses how it is
 * laid out, shows exactly what it will read, and keeps it only once confirmed.
 */

const ROLE_LABELS: [ColumnRole, string][] = [
  ['ignore', 'Not used'], ['date', 'Date'], ['description', 'Description'], ['amount', 'Amount (+ in, − out)'],
  ['in', 'Money in'], ['out', 'Money out'], ['balance', 'Balance'], ['category', 'Category'], ['sign', 'DR / CR marker'],
];

const dateText = (iso: string | null) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-SG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '–');
/** An amount with cents, in the file's own currency. */
const money = (m: Money | null, currency?: string) => h('span', { class: m?.isNegative() ? 'neg' : '' }, m ? inCurrency(fmtMoney(m, { decimals: 2 }), currency) : '–');
/** A short amount for tiles: S$193.6k, or S$45 when small. */
const short = (m: Money, currency?: string) => fmtMetric({ unit: 'money', currency }, m.amount, true);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function dropZone(rerender: () => void): HTMLElement {
  const take = async (files: FileList) => {
    // A long PDF takes a second or two.
    drop.classList.add('busy');
    drop.querySelector('strong')!.textContent = files.length === 1 ? `Reading ${files[0]!.name}…` : `Reading ${files.length} files…`;
    await takeFiles(files);
    rerender();
  };
  const input = h('input', {
    type: 'file', accept: `.xlsx,.xlsm,.csv,.txt,.tsv,.pptx,.docx,${Object.keys(CLAUDE_TYPES).map((x) => `.${x}`).join(',')}`, multiple: true, class: 'visually-hidden', id: 'any-file-input',
    onchange: (e: Event) => { const f = (e.target as HTMLInputElement).files; if (f?.length) void take(f); },
  });
  const drop = h('label', { class: 'drop', for: 'any-file-input' },
    h('strong', null, 'Drop any financial document here, or click to choose'),
    h('span', null, 'Bank statements, P&Ls, balance sheets, annual reports, investor decks, budgets, receipts and bills: Excel, CSV, PDF, PowerPoint, Word or photos. Several at once is fine. Nothing is kept until you have checked it.'),
    input);
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', async (e) => {
    e.preventDefault();
    drop.classList.remove('over');
    if (e.dataTransfer?.files.length) await take(e.dataTransfer.files);
  });
  return drop;
}

// ---------- checking a new file ----------

let toFill: string | null = null;

/** For a PDF the site read by itself: does it add up, and what to compare. */
function readHereNote(p: Pending, rerender: () => void): HTMLElement {
  const r = p.readHere!;
  const first = r.kind === 'invoice' ? note('This looks like an invoice your company sent. It is kept as a document, and does not go in the Monthly tracker: its money arrives with the bank statement.')
    : r.kind === 'table' ? note('This table was put together from the text of the PDF. Check that each figure is under the right heading.', 'warn')
    : r.check ? note(r.check.text, r.check.ok ? undefined : 'warn')
    : note('This statement prints no balance to check the lines against. Compare them with the original.', 'warn');
  return h('div', { class: 'stack' }, first,
    r.left ? note(`${plural(r.left, 'line')} with a date but no clear amount ${r.left === 1 ? 'was' : 'were'} left out.`, 'warn') : null,
    h('p', { class: 'muted small-print' }, 'Read here, in your browser: the file was not sent anywhere.',
      reader() ? [' ', h('button', {
        class: 'button small ghost',
        onclick: () => {
          for (const o of queue.filter((x) => x.readHere?.file === r.file)) queue.splice(queue.indexOf(o), 1);
          claudeQueue.unshift({ file: r.file, status: 'waiting' });
          rerender();
        },
      }, `Not right? Read it with ${reader()!.name}`)] : null));
}

function readByNote(p: Pending): HTMLElement {
  const r = p.readBy!;
  const usage = usageText(r.model, r.inputTokens, r.outputTokens);
  return h('div', { class: 'stack' },
    note(`Read by ${readerLabel(r.model)}${usage && readerName(r.model) === 'Claude' ? `: ${usage}` : ''}. Compare the lines below with the original before importing: ${readerName(r.model)} can misread a figure.`, 'warn'),
    r.check ? note(r.check.text, ...(r.check.ok ? [] : ['warn' as const])) : null,
    r.notes ? note(`${readerName(r.model)}’s note: ${r.notes}`) : null);
}

function rawPreview(p: Pending, grid: Grid, headerCells: HTMLElement[]): HTMLElement {
  const width = Math.max(...grid.rows.slice(p.headerRow, p.headerRow + 12).map((r) => r.length), 1);
  const rows = grid.rows.slice(p.headerRow + 1).filter((r) => r.some((c) => cellText(c) !== '')).slice(0, 8);
  return h('div', { class: 'table-wrap' }, h('table', { class: 'raw-table' },
    h('thead', null,
      h('tr', { class: 'role-row' }, headerCells),
      h('tr', null, Array.from({ length: width }, (_, c) => h('th', null, cellText(grid.rows[p.headerRow]?.[c]) || `Column ${c + 1}`)))),
    h('tbody', null, rows.map((r) => h('tr', null, Array.from({ length: width }, (_, c) => h('td', null, cellText(r[c]))))))));
}

function wizard(p: Pending, rerender: () => void): HTMLElement {
  const grid = p.grids[p.sheet]!;
  const width = Math.max(...grid.rows.slice(p.headerRow, p.headerRow + 12).map((r) => r.length), 1);
  const set = (change: () => void) => { change(); rerender(); };

  // What the file is, where its headings are.
  const controls = h('div', { class: 'form-grid wizard-controls' },
    p.grids.length > 1 ? h('label', null, 'Sheet',
      h('select', { onchange: (e: Event) => set(() => reguess(p, { sheet: Number((e.target as HTMLSelectElement).value) })) },
        p.grids.map((g, i) => h('option', { value: String(i), selected: i === p.sheet }, g.name)))) : null,
    h('label', null, 'Headings are on row',
      h('select', { onchange: (e: Event) => set(() => reguess(p, { sheet: p.sheet, headerRow: Number((e.target as HTMLSelectElement).value) })) },
        Array.from({ length: Math.min(grid.rows.length, 40) }, (_, r) => h('option', { value: String(r), selected: r === p.headerRow },
          `${r + 1}: ${grid.rows[r]?.map(cellText).filter(Boolean).slice(0, 3).join(' · ').slice(0, 48) || '(empty)'}`)))),
    h('div', { class: 'stack' }, h('span', { class: 'strong' }, 'This file is'),
      h('div', { class: 'tabs', role: 'tablist' },
        ([['transactions', 'A list of dated amounts'], ['table', 'A table of figures by period']] as const).map(([k, label]) =>
          h('button', { role: 'tab', class: `tab ${p.kind === k ? 'active' : ''}`, 'aria-selected': String(p.kind === k), onclick: () => set(() => { p.kind = k; }) }, label)))));

  // One choice per column, above the file's own first lines.
  let headerCells: HTMLElement[];
  if (p.kind === 'transactions') {
    headerCells = Array.from({ length: width }, (_, c) => h('th', null,
      h('select', {
        'aria-label': `Column ${c + 1} holds`, class: (p.roles[c] ?? 'ignore') === 'ignore' ? 'role-off' : 'role-on',
        onchange: (e: Event) => set(() => {
          const role = (e.target as HTMLSelectElement).value as ColumnRole;
          // One column per role (except "not used").
          if (role !== 'ignore') p.roles = p.roles.map((r) => (r === role ? 'ignore' : r));
          while (p.roles.length < width) p.roles.push('ignore');
          p.roles[c] = role;
        }),
      }, ROLE_LABELS.map(([v, label]) => h('option', { value: v, selected: (p.roles[c] ?? 'ignore') === v }, label)))));
  } else {
    headerCells = Array.from({ length: width }, (_, c) => {
      const role = c === p.labelCol ? 'label' : p.periodCols.includes(c) ? 'figures' : 'ignore';
      return h('th', null, h('select', {
        'aria-label': `Column ${c + 1} holds`, class: role === 'ignore' ? 'role-off' : 'role-on',
        onchange: (e: Event) => set(() => {
          const v = (e.target as HTMLSelectElement).value;
          p.periodCols = p.periodCols.filter((x) => x !== c);
          if (v === 'label') { if (p.labelCol >= 0 && p.labelCol !== c) p.periodCols = p.periodCols.filter((x) => x !== p.labelCol); p.labelCol = c; }
          else { if (p.labelCol === c) p.labelCol = -1; if (v === 'figures') p.periodCols = [...p.periodCols, c].sort((a, b) => a - b); }
        }),
      }, ([['ignore', 'Not used'], ['label', 'Line names'], ['figures', 'Figures for a period']] as const).map(([v, label]) => h('option', { value: v, selected: role === v }, label))));
    });
  }

  // What will actually be kept.
  let result: HTMLElement;
  let count = 0;
  if (p.kind === 'transactions') {
    const { rows, skipped } = readTransactions(grid, p.headerRow, p.roles, p.dayFirst);
    count = rows.length;
    const inSum = Money.sum(rows.map((r) => Money.of(r.amount)).filter((m) => !m.isNegative()));
    const outSum = Money.sum(rows.map((r) => Money.of(r.amount)).filter((m) => m.isNegative()));
    const hasDate = p.roles.includes('date');
    const hasAmount = p.roles.includes('amount') || p.roles.includes('in') || p.roles.includes('out');
    result = card('What will be imported',
      rows.length
        ? h('div', { class: 'kpis' },
          kpi('Lines', String(rows.length), `${dateText(rows[0]!.date)} to ${dateText(rows.at(-1)!.date)}`),
          kpi('Money in', short(inSum, p.currency), 'positive amounts'),
          kpi('Money out', short(outSum, p.currency), 'negative amounts'),
          kpi('Skipped', String(skipped), skipped ? 'rows without a date or an amount' : 'nothing left out'))
        : note(!hasDate || !hasAmount ? 'Choose which column holds the date and which holds the amount (or money in and money out).' : 'No line could be read with these choices. Check the heading row and the columns.', 'warn'),
      h('label', { class: 'toggle' }, h('input', { type: 'checkbox', checked: p.dayFirst, onchange: (e: Event) => set(() => { p.dayFirst = (e.target as HTMLInputElement).checked; }) }), ' Dates are written day first (31/12/2026)'),
      rows.length ? h('div', { class: 'table-wrap' }, h('table', null,
        h('thead', null, h('tr', null, h('th', null, 'Date'), h('th', null, 'Description'), h('th', null, 'Category'), h('th', { class: 'num' }, 'Amount'), h('th', { class: 'num' }, 'Balance'))),
        h('tbody', null, rows.slice(0, 8).map((r) => h('tr', null,
          h('td', null, dateText(r.date)), h('td', null, r.description), h('td', null, r.category ?? ''),
          h('td', { class: 'num' }, money(Money.of(r.amount), p.currency)), h('td', { class: 'num' }, money(r.balance ? Money.of(r.balance) : null, p.currency))))))) : null);
  } else {
    const t = p.labelCol >= 0 && p.periodCols.length ? readTable(grid, p.headerRow, p.labelCol, p.periodCols) : { periods: [], lines: [], skipped: 0 };
    count = t.lines.length;
    result = card('What will be imported',
      t.lines.length
        ? h('p', null, `${plural(t.lines.length, 'line')} over ${plural(t.periods.length, 'period')}${t.skipped ? `; ${plural(t.skipped, 'row')} without any figure left out (section titles, notes)` : ''}.`)
        : note('Choose the column with the line names and at least one column of figures.', 'warn'),
      t.lines.length ? h('div', { class: 'table-wrap' }, h('table', null,
        h('thead', null, h('tr', null, h('th', null, 'Line'), t.periods.map((x) => h('th', { class: 'num' }, x.label, x.months ? h('div', { class: 'th-sub' }, `${x.months} month${x.months > 1 ? 's' : ''}`) : null)))),
        h('tbody', null, t.lines.slice(0, 10).map((l) => h('tr', null, h('td', null, l.label),
          t.periods.map((x) => h('td', { class: 'num' }, money(l.values[x.key] != null ? Money.of(l.values[x.key]!) : null, p.currency)))))))) : null);
  }

  const lists = p.document ? [] : app.state.datasets.filter((d): d is TransactionsDataset => d.kind === 'transactions' && !d.document);
  const keep = h('div', { class: 'card' },
    h('h2', null, 'Keep it'),
    h('div', { class: 'form-grid' },
      h('label', null, 'Name', h('input', { value: p.name, maxlength: 60, onchange: (e: Event) => { p.name = (e.target as HTMLInputElement).value.trim() || p.name; } })),
      h('label', null, 'Currency of the amounts',
        h('select', { onchange: (e: Event) => set(() => { p.currency = (e.target as HTMLSelectElement).value; }) },
          Object.keys(CURRENCIES).map((c) => h('option', { value: c, selected: p.currency === c }, c)))),
      p.kind === 'transactions' && lists.length ? h('label', null, 'Add to',
        h('select', { onchange: (e: Event) => { p.target = (e.target as HTMLSelectElement).value; } },
          h('option', { value: 'new', selected: p.target === 'new' }, 'A new imported file'),
          lists.map((d) => h('option', { value: d.id, selected: p.target === d.id }, `“${d.name}” (lines already there are skipped)`)))) : null),
    p.readBy || p.readHere ? null : h('label', { class: 'toggle' }, h('input', { type: 'checkbox', checked: p.remember, onchange: (e: Event) => { p.remember = (e.target as HTMLInputElement).checked; } }), ' Remember this layout, so the next file like it is read the same way'),
    h('div', { class: 'actions' },
      h('button', {
        class: 'button primary', disabled: count === 0,
        onclick: async () => {
          const times = timesIn(grid);
          const id = await commit(p);
          queue.shift();
          const table = app.state.datasets.find((d): d is TableDataset => d.id === id && d.kind === 'table');
          if (table) {
            // A P&L or a balance sheet can fill the sections: that comes next.
            const draft = placeDraftOf(table, times);
            if (worthPlacing(draft.tables[0]!)) { placeQueue.push(draft); if (location.hash === '#/imports') rerender(); else location.hash = '#/imports'; return; }
          }
          // A statement read by an AI goes on to the Monthly tracker, as announced before it was sent.
          const ds = app.state.datasets.find((d) => d.id === id);
          const fills = Boolean(p.readBy || p.readHere) && ds?.kind === 'transactions' && fillProblem(app.state.pack, ds) === null;
          if (fills) { if (p.readBy) matchWhenOpened(id); toFill ??= id; }
          if (queue.length || billQueue.length || placeQueue.length || claudeQueue.length) { rerender(); return; }
          // After several files (or accounts), the first statement that can fill the tracker comes next.
          location.hash = `#/imports/${encodeURIComponent(toFill ?? id)}${toFill ? '/fill' : ''}`;
          toFill = null;
        },
      }, 'Import'),
      h('button', { class: 'button', onclick: () => set(() => { queue.shift(); }) }, 'Cancel'),
      queue.length > 1 ? h('span', { class: 'muted' }, `Then ${queue.length - 1} more file${queue.length > 2 ? 's' : ''} to check.`) : null));

  return page(`Check how the file is read`, null,
    h('div', { class: 'card' },
      h('h2', null, p.fileName),
      p.readBy ? readByNote(p) : p.readHere ? readHereNote(p, rerender) : p.recognised ? note(`Recognised: same headings as “${p.recognised.name}”, read the same way as last time. Check the preview, then import.`) : note('The columns below are a guess. Change any choice that is wrong; the preview follows straight away.'),
      controls,
      rawPreview(p, grid, headerCells)),
    result,
    keep);
}

// ---------- a document for the AI ----------

/** The free AI, wherever it is not connected yet, also next to a Claude key that may have no credit left. */
const offerFree = (rerender: () => void, compact = false) => (readers().some((r) => r.who === 'free') ? null : freeAiCard(rerender, { compact }));

const sizeText = (bytes: number) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
const kindText = (f: File) => (/\.pdf$/i.test(f.name) ? 'PDF' : /\.pptx$/i.test(f.name) ? 'PowerPoint' : /\.docx$/i.test(f.name) ? 'Word' : 'Picture');

/** A PDF that asks for a password: it is typed here, used once to open the file, and not kept. */
function lockedScreen(job: ClaudeJob, fileLine: HTMLElement, remove: () => void, more: HTMLElement | null, rerender: () => void): HTMLElement {
  const input = h('input', { type: 'password', autocomplete: 'off', 'aria-label': 'Password of this PDF', class: 'key-input' });
  const open = async (e: Event) => {
    e.preventDefault();
    if (!input.value) { input.focus(); return; }
    claudeQueue.splice(claudeQueue.indexOf(job), 1);
    try { await readPdfHere(job.file, input.value); } catch (err) { toast(`${job.file.name}: ${(err as Error).message}`, 'error'); }
    // Still waiting files stay behind the one just opened.
    const back = claudeQueue.findIndex((j) => j.file === job.file);
    if (back > 0) claudeQueue.unshift(...claudeQueue.splice(back, 1));
    rerender();
  };
  return page('This PDF is locked', null, card(null, fileLine,
    job.why === 'wrong-password' ? note('That password did not open it. Try again.', 'warn') : null,
    h('p', null, 'Banks often protect statements with a password. It is used here to open the file, and it is not saved or sent.'),
    h('form', { class: 'key-form', onsubmit: (e: Event) => void open(e) }, h('label', null, 'Password of this PDF', input), h('button', { class: 'button primary', type: 'submit' }, 'Open it')),
    h('div', { class: 'actions' }, h('button', { class: 'button', onclick: remove }, 'Cancel'), more)));
}

/** A scan, a photo or a document the site could not make sense of, when no AI is connected. */
function unreadScreen(job: ClaudeJob, fileLine: HTMLElement, remove: () => void, more: HTMLElement | null, rerender: () => void): HTMLElement {
  const why = job.why === 'photo' ? 'This is a picture. There is no text inside it that the site could read.'
    : job.why === 'scan' ? 'This PDF is a scan: a picture of each page, with no text inside that the site could read.'
    : job.why === 'office' ? 'Reports and presentations need an AI to understand them.'
    : 'No list of payments, table or invoice was recognised in this PDF.';
  const type = async () => {
    claudeQueue.splice(claudeQueue.indexOf(job), 1);
    try { await typeItIn(job.file); } catch { toast('The document could not be shown. You can still type it in under Bills & receipts.', 'error'); }
    rerender();
  };
  return page('The site can’t read this one alone', null, card(null, fileLine, note(why, 'warn')), freeAiCard(rerender, { compact: true }), card(freeAiCard(rerender) ? 'Or without an AI' : null,
    h('ul', { class: 'way-out' },
      h('li', null, h('strong', null, 'A bank or card statement? '), 'Download it again from your bank’s website, as a PDF, Excel or CSV file. That original holds its text, and is read here in a second.'),
      h('li', null, h('strong', null, 'A receipt or a bill? '), 'Type it in: the form opens with the document next to it.')),
    h('div', { class: 'actions' },
      h('button', { class: `button ${freeAiCard(rerender) ? '' : 'primary'}`, onclick: () => void type() }, 'Type it in as a receipt or bill'),
      h('button', { class: 'button', onclick: remove }, 'Remove this file'), more),
    words.withKey ? h('p', { class: 'muted small-print' }, words.withKey[0], h('a', { href: '#/data' }, words.withKey[1]), words.withKey[2]) : null));
}

function claudeScreen(job: ClaudeJob, rerender: () => void): HTMLElement {
  const by = reader();
  const more = claudeQueue.length > 1 ? h('span', { class: 'muted' }, `Then ${claudeQueue.length - 1} more file${claudeQueue.length > 2 ? 's' : ''} to read.`) : null;
  const fileLine = h('p', { class: 'claude-file' }, h('span', { class: 'file-kind' }, kindText(job.file)), h('strong', null, job.file.name), h('span', { class: 'muted' }, sizeText(job.file.size)));
  const remove = () => { job.abort?.abort(); claudeQueue.splice(claudeQueue.indexOf(job), 1); rerender(); };

  if (job.why === 'locked' || job.why === 'wrong-password') return lockedScreen(job, fileLine, remove, more, rerender);
  if (!by) return unreadScreen(job, fileLine, remove, more, rerender);

  if (job.status === 'reading') {
    const status = h('p', { class: 'claude-progress', 'aria-live': 'polite' });
    const tick = () => {
      if (!status.isConnected && job.status !== 'reading') return;
      const secs = Math.round((Date.now() - (job.startedAt ?? Date.now())) / 1000);
      status.textContent = job.stage ? `${job.stage} (${secs} s)` : job.written
        ? `Writing the answer: ${job.written.toLocaleString('en')} characters so far (${secs} s)`
        : `Reading the document (${secs} s). A long statement can take a minute or two.`;
      if (job.status === 'reading') setTimeout(tick, 500);
    };
    tick();
    return page(`Read it with ${by.name}`, null,
      card(null, fileLine,
        h('div', { class: 'claude-reading' }, h('span', { class: 'boot-spinner', 'aria-hidden': 'true' }), h('div', null, h('strong', null, `${by.label} is reading it`), status)),
        h('div', { class: 'actions' }, h('button', { class: 'button', onclick: () => job.abort?.abort() }, 'Stop'), more)));
  }

  // While a file is read in the background, a form being filled in must not be redrawn: only when its turn on screen changes.
  const changed = () => { if (location.hash.startsWith('#/imports') && (onScreen === null || onScreen !== current() || claudeQueue.some((j) => j === onScreen))) rerender(); };
  const send = () => { void sendToClaude(job, changed); };
  const waiting = claudeQueue.filter((j) => j.status !== 'reading');
  const sendAll = async () => { for (const j of waiting) if (claudeQueue.includes(j)) await sendToClaude(j, changed); };
  // A report with text inside can also be read here, one table at a time.
  const alone = async () => {
    claudeQueue.splice(claudeQueue.indexOf(job), 1);
    try { await readPdfHere(job.file, undefined, true); } catch (err) { toast(`${job.file.name}: ${(err as Error).message}`, 'error'); }
    rerender();
  };
  return page(`Read it with ${by.name}`, null,
    card(null, fileLine,
      job.status === 'failed' ? note(job.error ?? `${by.name} could not read this file.`, 'warn')
        : job.why === 'scan' ? note('This PDF is a scan, with no text inside, so the site cannot read it by itself.')
        : job.why === 'report' ? note('This looks like a financial report, but the site could not make its figures add up by itself. An AI can tell its statements apart and say what each line is.')
        : job.why === 'unclear' ? note('The site found no list of payments, table or invoice in this PDF by itself.') : null,
      h('p', null, `${by.label} will read it, find the figures and say where each one belongs. You then check every line before anything is kept.`),
      note(`This file${companyName() === 'Your company' ? ' is' : ' and your company’s name are'} ${words.sentTo(by.who)}.${app.state.pack?.months.length ? ' If it is a bank or card statement, its payments are then matched to your Monthly tracker: for that, the names of your tracker’s lines are sent too.' : ''} The figures saved in Financials and your other files are never sent.`),
      h('div', { class: 'actions' },
        h('button', { class: 'button primary', onclick: send }, job.status === 'failed' ? 'Try again' : `Read it with ${by.name}`),
        waiting.length > 1 ? h('button', { class: 'button', onclick: () => void sendAll() }, `Send all ${waiting.length} files`) : null,
        job.why === 'report' ? h('button', { class: 'button', onclick: () => void alone() }, 'Read it here, without AI') : null,
        h('button', { class: 'button', onclick: remove }, job.status === 'failed' ? 'Remove this file' : 'Cancel'),
        words.changeModel && by.who === 'claude' ? h('a', { class: 'button ghost', href: '#/data' }, words.changeModel) : null,
        more)),
    offerFree(rerender, true));
}

// ---------- the list of imported files ----------

function describe(d: Dataset): string {
  if (d.kind === 'transactions') {
    const t = totals(d);
    return `${plural(d.rows.length, 'line')}, ${dateText(t.first)} to ${dateText(t.last)}${d.currency && d.currency !== 'SGD' ? `, in ${d.currency}` : ''}`;
  }
  return `${d.lines.length} lines over ${d.periods.length} periods (${d.periods.map((p) => p.label).slice(0, 4).join(', ')}${d.periods.length > 4 ? '…' : ''})`;
}

async function remove(d: Dataset): Promise<void> {
  if (!(await confirmBox(`Delete the imported file “${d.name}”? The original file on your computer is not touched.`))) return;
  app.state.datasets = app.state.datasets.filter((x) => x.id !== d.id);
  await persist({ kind: 'edit', summary: `Deleted the imported file “${d.name}”` });
  toast(`“${d.name}” deleted`);
}

function overview(rerender: () => void): HTMLElement {
  const ds = app.state.datasets;
  const layouts = app.state.layouts;
  return page('Import a file', null,
    card('Bring in any file',
      dropZone(rerender),
      h('p', { class: 'muted small-print' }, reader()?.who === 'free' ? words.importFree : reader() ? words.importReady(reader()!.label, maskKey(claudeSettings().key)) : words.importNotReady)),
    offerFree(rerender),
    ds.length ? card('Your imported files',
      h('ul', { class: 'file-list' }, ds.map((d) => h('li', null,
        h('div', { class: 'file-main' },
          h('a', { class: 'file-name', href: `#/imports/${encodeURIComponent(d.id)}` }, d.name),
          h('span', { class: 'file-kind' }, d.kind === 'table' ? 'Table by period' : d.document ? 'Invoice' : 'List of dated amounts'),
          h('span', { class: 'muted' }, describe(d))),
        h('div', { class: 'actions' },
          h('a', { class: 'button small', href: `#/imports/${encodeURIComponent(d.id)}` }, 'Open'),
          h('button', { class: 'button small ghost', onclick: async () => { await remove(d); rerender(); } }, 'Delete'))))),
      note('Every figure of an imported file can be found with the search bar, added to My statements and put in the PDF.')) : null,
    layouts.length ? card('Layouts it recognises',
      h('ul', { class: 'file-list' }, layouts.map((l) => h('li', null,
        h('div', { class: 'file-main' }, h('span', { class: 'strong' }, l.name), h('span', { class: 'muted' }, `${l.kind === 'transactions' ? 'List of dated amounts' : 'Table by period'}, saved ${dateText(l.savedAt.slice(0, 10))}`)),
        h('button', {
          class: 'button small ghost',
          onclick: async () => {
            app.state.layouts = app.state.layouts.filter((x) => x !== l);
            await persist({ kind: 'settings', summary: `Forgot the layout “${l.name}”` });
            rerender();
          },
        }, 'Forget'))))) : null);
}

// ---------- one imported file ----------

let showAll = false;

function transactionsView(d: TransactionsDataset, rerender: () => void): HTMLElement[] {
  const t = totals(d);
  const ms = monthly(d);
  const cur = d.currency;
  const cats = byCategory(d);
  const hasCats = cats.some((c) => c.category !== NO_CATEGORY);
  const pal = palette();
  const filter = h('input', { type: 'search', class: 'filter-input', placeholder: 'Filter lines: type a word or an amount', 'aria-label': 'Filter lines' });
  const body = h('tbody');
  const newestFirst = [...d.rows].reverse();
  const fill = () => {
    const q = filter.value.trim().toLowerCase();
    const rows = q ? newestFirst.filter((r) => `${r.description} ${r.category ?? ''} ${r.amount} ${dateText(r.date)}`.toLowerCase().includes(q)) : newestFirst;
    clear(body);
    body.append(...rows.slice(0, showAll || q ? 2000 : 100).map((r) => h('tr', null,
      h('td', null, dateText(r.date)), h('td', null, r.description), hasCats ? h('td', null, r.category ?? '') : null,
      h('td', { class: 'num' }, money(Money.of(r.amount), cur)), h('td', { class: 'num' }, money(r.balance ? Money.of(r.balance) : null, cur)))));
  };
  filter.addEventListener('input', fill);
  fill();
  return [
    h('div', { class: 'kpis' },
      kpi('Money in', short(t.moneyIn, cur), `${dateText(t.first)} to ${dateText(t.last)}`),
      kpi('Money out', short(t.moneyOut, cur), plural(d.rows.length, 'line')),
      kpi('Net', short(t.net, cur), 'money in minus money out', t.net.isNegative() ? 'bad' : 'good'),
      t.latestBalance ? kpi('Latest balance', short(t.latestBalance, cur), 'as written in the file') : kpi('Months', String(ms.length), 'with at least one line')),
    card('Month by month',
      chart({
        type: 'bar',
        data: {
          labels: ms.map((m) => monthLabel(m.month)),
          datasets: [
            { label: 'Money in', data: ms.map((m) => toNumber(m.moneyIn)), backgroundColor: pal[4] },
            { label: 'Money out', data: ms.map((m) => toNumber(m.moneyOut)), backgroundColor: pal[3] },
          ],
        },
        options: { plugins: { legend: { position: 'bottom' } }, scales: { x: { stacked: true }, y: { stacked: true } } },
      }, 260),
      h('div', { class: 'table-wrap' }, h('table', null,
        h('thead', null, h('tr', null, h('th', null, 'Month'), h('th', { class: 'num' }, 'Money in'), h('th', { class: 'num' }, 'Money out'), h('th', { class: 'num' }, 'Net'), h('th', { class: 'num' }, 'Balance at month end'))),
        h('tbody', null, ms.map((m) => h('tr', null, h('td', null, monthLabel(m.month)), h('td', { class: 'num' }, money(m.moneyIn, cur)), h('td', { class: 'num' }, money(m.moneyOut, cur)), h('td', { class: 'num' }, money(m.net, cur)), h('td', { class: 'num' }, money(m.closing, cur)))))))),
    hasCats ? card('By category',
      h('div', { class: 'table-wrap' }, h('table', null,
        h('thead', null, h('tr', null, h('th', null, 'Category'), h('th', { class: 'num' }, 'Lines'), h('th', { class: 'num' }, 'Money in'), h('th', { class: 'num' }, 'Money out'), h('th', { class: 'num' }, 'Net'))),
        h('tbody', null, cats.map((c) => h('tr', null, h('td', null, c.category), h('td', { class: 'num' }, String(c.count)), h('td', { class: 'num' }, money(c.moneyIn, cur)), h('td', { class: 'num' }, money(c.moneyOut, cur)), h('td', { class: 'num' }, money(c.net, cur)))))))) : null,
    card('Every line',
      h('div', { class: 'toolbar' }, filter,
        d.rows.length > 100 ? h('button', { class: 'button small', onclick: () => { showAll = !showAll; rerender(); } }, showAll ? 'Show the latest 100' : `Show all ${d.rows.length}`) : null),
      h('div', { class: 'table-wrap' }, h('table', null,
        h('thead', null, h('tr', null, h('th', null, 'Date'), h('th', null, 'Description'), hasCats ? h('th', null, 'Category') : null, h('th', { class: 'num' }, 'Amount'), h('th', { class: 'num' }, 'Balance'))),
        body))),
  ].filter((x): x is HTMLElement => x !== null);
}

function tableView(d: TableDataset): HTMLElement[] {
  return [card(null,
    h('div', { class: 'table-wrap' }, h('table', { class: 'statement' },
      h('thead', null, h('tr', null, h('th', null, 'Line'), d.periods.map((p) => h('th', { class: 'num' }, p.label)))),
      h('tbody', null, d.lines.map((l) => h('tr', null, h('td', null, l.label),
        d.periods.map((p) => h('td', { class: 'num' }, money(l.values[p.key] != null ? Money.of(l.values[p.key]!) : null, d.currency)))))))),
    note('Search any of these lines with the search bar to see it over time, or add it to My statements.'))];
}

function placeCard(d: TableDataset): HTMLElement {
  return card('Put these figures in your sections',
    h('p', null, d.placed ? `Used for: ${d.placed.where.join(', ')}. Open it again to change where its figures go.` : 'Say what each line is and where each period goes: Financial statements, Year to date or the Monthly tracker.'),
    h('div', { class: 'actions' }, h('a', { class: `button ${d.placed ? '' : 'primary'}`, href: `#/imports/${encodeURIComponent(d.id)}/place` }, d.placed ? 'Open again' : 'Put them in')));
}

function datasetScreen(id: string, rerender: () => void): HTMLElement {
  const d = app.state.datasets.find((x) => x.id === id);
  if (!d) return page('File not found', null, emptyState('This imported file is not here', 'It may have been deleted. The list of imported files is under Financials, Import a file.', { label: 'Imported files', href: '#/imports' }));
  const settings = card('About this file',
    h('div', { class: 'form-grid' },
      h('label', null, 'Name', h('input', {
        value: d.name, maxlength: 60,
        onchange: async (e: Event) => {
          const v = (e.target as HTMLInputElement).value.trim();
          if (!v || v === d.name) return;
          const old = d.name;
          d.name = v;
          await persist({ kind: 'edit', summary: `Renamed the imported file “${old}” to “${v}”` });
          rerender();
        },
      })),
      h('div', { class: 'stack' }, h('span', { class: 'strong' }, 'Built from'), h('span', { class: 'muted' }, d.sources.join(', ')))),
    h('div', { class: 'actions' },
      h('a', { class: 'button small', href: '#/imports' }, 'Import another file'),
      h('button', { class: 'button small danger', onclick: async () => { await remove(d); location.hash = '#/imports'; } }, 'Delete this file')));
  return page(d.name, h('a', { class: 'button small', href: '#/imports' }, 'All imported files'),
    d.kind === 'transactions' ? fillCard(d) : placeCard(d),
    ...(d.kind === 'transactions' ? transactionsView(d, rerender) : tableView(d)),
    settings);
}

/** What the page shows now, out of everything waiting: files to check first, then files to send. */
const current = (): object | null => queue[0] ?? billQueue[0] ?? placeQueue[0] ?? claudeQueue[0] ?? null;

/** Files already imported, opened again to say where their figures go. */
const reopened = new Map<string, PlaceDraft>();
let onScreen: object | null = null;

export function importsScreen(rerender: () => void, param = ''): HTMLElement {
  if (param.endsWith('/fill')) {
    const ds = app.state.datasets.find((d): d is TransactionsDataset => d.kind === 'transactions' && `${d.id}/fill` === param);
    if (ds) return fillScreen(ds, rerender);
  }
  if (param.endsWith('/place')) {
    const id = param.replace(/\/place$/, '');
    const ds = app.state.datasets.find((d): d is TableDataset => d.kind === 'table' && d.id === id);
    if (ds) {
      const draft = reopened.get(id) ?? placeDraftOf(ds);
      reopened.set(id, draft);
      return placeScreen(draft, rerender, (to) => { reopened.delete(id); location.hash = to || `#/imports/${encodeURIComponent(id)}`; });
    }
  }
  if (param) return datasetScreen(param.replace(/\/(fill|place)$/, ''), rerender);
  onScreen = current();
  if (queue[0]) return wizard(queue[0], rerender);
  if (billQueue[0]) return checkBills(billQueue[0], rerender);
  if (placeQueue[0]) {
    return placeScreen(placeQueue[0], rerender, (to) => {
      placeQueue.shift();
      if (current() || !to) rerender(); else location.hash = to;
    });
  }
  return claudeQueue[0] ? claudeScreen(claudeQueue[0], rerender) : overview(rerender);
}
