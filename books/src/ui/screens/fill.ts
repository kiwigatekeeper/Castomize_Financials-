import type { ManagementPack, TransactionsDataset } from '../../domain/datasets';
import { Money } from '../../domain/money';
import { ClaudeError, MAX_PAYMENTS, usageText } from '../../import/claude';
import { matchLines } from '../../import/reading';
import {
  after, applyFill, checkBalances, fillProblem, inTracker, paymentGroups, planFill, reuseMatches, sharedLines, suggestLines,
  type FillMode, type FillRow, type PaymentGroup,
} from '../../reporting/fill';
import { monthLabel } from '../../reporting/management';
import { addLog, saveBills, saveDatasets } from '../../store/db';
import { reader, readerLabel, readerName } from '../../store/reader';
import { app, persist } from '../app';
import { card, moneyCell, note, page } from '../components';
import { h, toast } from '../dom';
import { words } from '../words';

/**
 * "Fill the Monthly tracker": from an imported statement to the tracker, in two
 * steps on one page. First each payment gets a line (by Claude, or by hand),
 * then the monthly sums are shown next to the tracker's figures and only the
 * ticked ones are written.
 */

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-SG', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const lists = () => app.state.datasets.filter((d): d is TransactionsDataset => d.kind === 'transactions');
const trackerMonths = (pack: ManagementPack) => pack.months.map((m) => monthLabel(m.month)).join(', ');

// ---------- what the page remembers while it is open ----------

interface Job { status: 'matching' | 'failed'; error?: string; startedAt: number; abort: AbortController }
const jobs = new Map<string, Job>();
/** Files whose payments go to the AI as soon as the page opens (the person was told before sending the file). */
const onOpen = new Set<string>();
/** The person's own choices in step 2, by file and cell. Anything not in here follows the proposal. */
const choices = new Map<string, { mode?: FillMode; ticked?: boolean }>();
/** The order of the payments, kept while choosing so that rows don't jump away. */
const orders = new Map<string, string[]>();

export function matchWhenOpened(id: string): void { onOpen.add(id); }

// ---------- the way in, on the page of an imported file ----------

export function fillCard(d: TransactionsDataset): HTMLElement | null {
  const pack = app.state.pack;
  const problem = fillProblem(pack, d);
  if (problem === 'document') return note('This is one invoice, not an account statement. It does not go in the Monthly tracker: its money arrives with the bank statement, and would be counted twice.');
  if (problem === 'no-pack' || problem === 'no-months') {
    return note(h('span', null, 'To fill the Monthly tracker from this file, bring in a P&L for this year first (or your YTD / projections workbook), under ', h('a', { href: '#/imports' }, 'Import a file'), '.'));
  }
  if (problem === 'currency') return note(`This file is in ${d.currency}, and the Monthly tracker in ${pack!.currency}. Amounts are not converted, so it cannot fill the tracker.`);
  if (problem === 'other-months') return note(`None of these lines are in the months of your Monthly tracker (${trackerMonths(pack!)}), so there is nothing to fill in.`);
  const done = Object.keys(d.filled ?? {}).length;
  return card('Fill the Monthly tracker',
    h('p', null, done
      ? 'You have used this file to fill the Monthly tracker. Open it again if lines were added or to change a match: nothing is counted twice.'
      : 'Match each payment to a line of the tracker, check the monthly totals, and put them in.'),
    h('div', { class: 'actions' }, h('a', { class: `button ${done ? '' : 'primary'}`, href: `#/imports/${encodeURIComponent(d.id)}/fill` }, done ? 'Open again' : 'Fill the Monthly tracker')));
}

// ---------- matching with an AI ----------

async function matchPayments(d: TransactionsDataset, rerender: () => void): Promise<void> {
  const pack = app.state.pack;
  const model = reader()?.model;
  if (!pack || !model || jobs.get(d.id)?.status === 'matching') return;
  const groups = paymentGroups(pack, d, app.state.bills).filter((g) => g.line === undefined).slice(0, MAX_PAYMENTS);
  if (!groups.length) return;
  const changed = () => { if (location.hash === `#/imports/${encodeURIComponent(d.id)}/fill`) rerender(); };
  const job: Job = { status: 'matching', startedAt: Date.now(), abort: new AbortController() };
  jobs.set(d.id, job);
  changed();
  try {
    const res = await matchLines({
      signal: job.abort.signal,
      lines: pack.lines.map((l) => ({ id: l.id, label: l.label, kind: l.kind, group: l.kind === 'cost' ? l.costCategory : l.revenueType })),
      payments: groups.map((g) => ({ description: g.description, direction: g.direction, entries: g.rows.map((t) => ({ date: t.date, amount: Money.of(t.amount).abs().toString() })) })),
    });
    // The file is looked up again: the page may have reloaded its data while Claude was working.
    const now = lists().find((x) => x.id === d.id);
    if (!now || !app.state.pack) { jobs.delete(d.id); return; }
    const answers = new Map(groups.map((g, i) => [g.key, res.lines[i]]));
    // A payment decided by hand in the meantime keeps that decision.
    for (const g of paymentGroups(app.state.pack, now, app.state.bills)) {
      const line = answers.get(g.key);
      if (g.line === undefined && line !== undefined) for (const t of g.rows) t.line = line;
    }
    now.noticed = { points: res.points, model, at: new Date().toISOString() };
    orders.delete(d.id);
    await saveDatasets(app.state.datasets);
    const usage = usageText(model, res.inputTokens, res.outputTokens);
    await addLog({ kind: 'import', summary: `${readerLabel(model)} matched the payments of “${d.name}”${usage ? `: ${usage}` : ''}` });
    jobs.delete(d.id);
  } catch (e) {
    job.status = 'failed';
    job.error = e instanceof ClaudeError ? e.message : `Something went wrong: ${(e as Error).message}`;
  } finally {
    changed();
  }
}

function matchBlock(d: TransactionsDataset, undecided: number, rerender: () => void): HTMLElement | null {
  const by = reader();
  const job = jobs.get(d.id);
  if (job?.status === 'matching') {
    const status = h('p', { class: 'claude-progress', 'aria-live': 'polite' }, by?.who === 'free' ? 'This can take a few minutes when the free service is busy.' : 'This usually takes less than a minute.');
    return h('div', { class: 'claude-reading' }, h('span', { class: 'boot-spinner', 'aria-hidden': 'true' }),
      h('div', null, h('strong', null, `${by?.label ?? 'The AI'} is matching the payments`), status),
      h('button', { class: 'button small', onclick: () => job.abort.abort() }, 'Stop'));
  }
  if (!undecided) return null;
  const asked = d.noticed !== undefined && !job;
  if (!by) return note(h('span', null, words.matchNotReady[0], words.matchNotReady[1] ? h('a', { href: '#/data' }, words.matchNotReady[1]) : null, words.matchNotReady[2]));
  return h('div', { class: 'fill-block' },
    asked ? h('p', null, `${readerName(d.noticed!.model)} left ${plural(undecided, 'payment')} for you to decide: choose ${undecided === 1 ? 'its line' : 'their lines'} below.`) : null,
    job?.status === 'failed' ? note(job.error ?? 'These payments could not be matched.', 'warn') : null,
    h('div', { class: 'actions' }, h('button', { class: `button ${asked ? 'small' : 'primary'}`, onclick: () => void matchPayments(d, rerender) }, job ? 'Try again' : asked ? `Ask ${by.name} again` : `Match ${plural(undecided, 'payment')} with ${by.name}`)),
    h('p', { class: 'muted small-print' }, words.matchSends(by.who)));
}

// ---------- step 1: a line for each payment ----------

const UNDECIDED = '';
const NOT_COUNTED = '-';

function ordered(d: TransactionsDataset, groups: PaymentGroup[]): PaymentGroup[] {
  const keep = orders.get(d.id);
  const rank = (g: PaymentGroup) => (g.line === undefined ? 0 : g.hint === 'name' ? 1 : g.hint ? 2 : 3);
  const sorted = [...groups].sort((a, b) => {
    if (keep) { const [i, j] = [keep.indexOf(a.key), keep.indexOf(b.key)]; if (i !== j) return (i < 0 ? Infinity : i) - (j < 0 ? Infinity : j); }
    return rank(a) - rank(b) || b.total.abs().compare(a.total.abs());
  });
  orders.set(d.id, sorted.map((g) => g.key));
  return sorted;
}

function paymentsTable(d: TransactionsDataset, pack: ManagementPack, groups: PaymentGroup[], rerender: () => void): HTMLElement {
  const option = (value: string, label: string, g: PaymentGroup) => h('option', { value, selected: (g.line === undefined ? UNDECIDED : g.line === null ? NOT_COUNTED : g.line) === value }, label);
  const row = (g: PaymentGroup) => {
    const first = g.rows[0]!;
    const name = g.description || 'No description';
    return h('tr', { class: g.line === undefined ? 'undecided' : '' },
      h('td', null, h('span', { class: 'pay-text' }, name),
        h('span', { class: 'pay-sub' }, g.rows.length === 1 ? day(first.date) : `${g.rows.length} payments, ${day(first.date)} to ${day(g.rows.at(-1)!.date)}`),
        g.hint ? h('span', { class: 'pay-hint' }, g.hint === 'before' ? 'Same line as last time' : 'Suggested from its wording: check it') : null,
        g.bills.length ? h('span', { class: 'pay-sub' }, `Receipt: ${g.bills.slice(0, 3).map((b) => [b.supplier, b.what].filter(Boolean).join(', ')).join('; ')}${g.bills.length > 3 ? '…' : ''}`) : null),
      h('td', { class: 'num' }, moneyCell(g.total, 2)),
      h('td', null, h('select', {
        'aria-label': `Line for ${name}, money ${g.direction}`,
        onchange: async (e: Event) => {
          const v = (e.target as HTMLSelectElement).value;
          // The receipts behind these payments follow.
          for (const t of [...g.rows, ...g.bills]) { if (v === UNDECIDED) delete t.line; else t.line = v === NOT_COUNTED ? null : v; }
          for (const t of g.rows) { if (v === UNDECIDED) t.hint = 'no'; else delete t.hint; }
          await saveBills(app.state.bills, app.state.datasets);
          rerender();
        },
      },
      option(UNDECIDED, 'Choose a line', g),
      option(NOT_COUNTED, 'Not income or a cost', g),
      h('optgroup', { label: 'Revenue' }, pack.lines.filter((l) => l.kind === 'revenue').map((l) => option(l.id, l.label, g))),
      h('optgroup', { label: 'Costs' }, pack.lines.filter((l) => l.kind === 'cost').map((l) => option(l.id, l.label, g))))));
  };
  return h('div', { class: 'table-wrap' }, h('table', { class: 'fill-table' },
    h('thead', null, h('tr', null, h('th', null, 'Payment'), h('th', { class: 'num' }, 'Amount'), h('th', null, 'Line in the tracker'))),
    h('tbody', null, ordered(d, groups).map(row))));
}

// ---------- step 2: the monthly figures ----------

function chosen(d: TransactionsDataset, row: FillRow): { mode: FillMode; ticked: boolean; same: boolean } {
  const c = choices.get(`${d.id}|${row.key}`);
  const mode = c?.mode ?? row.mode;
  const same = row.current !== null && after(row, mode).equals(row.current);
  return { mode, same, ticked: !same && (c?.ticked ?? row.ticked) };
}

function figuresTable(d: TransactionsDataset, rows: FillRow[], rerender: () => void): HTMLElement {
  const set = (row: FillRow, change: { mode?: FillMode; ticked?: boolean }) => {
    const k = `${d.id}|${row.key}`;
    choices.set(k, { ...choices.get(k), ...change });
    rerender();
  };
  return h('div', { class: 'table-wrap' }, h('table', { class: 'fill-table' },
    h('thead', null, h('tr', null, h('th', { class: 'tick' }, h('span', { class: 'visually-hidden' }, 'Put in')), h('th', null, 'Line'), h('th', { class: 'num' }, 'In the tracker now'), h('th', { class: 'num' }, 'From this file'), h('th', null, 'What to do'), h('th', { class: 'num' }, 'Tracker after'))),
    h('tbody', null, rows.map((row) => {
      const c = chosen(d, row);
      const what = `${row.label}, ${monthLabel(row.month)}`;
      return h('tr', { class: c.ticked ? '' : 'not-ticked' },
        h('td', { class: 'tick' }, h('input', { type: 'checkbox', checked: c.ticked, disabled: c.same, 'aria-label': `Put in ${what}`, onchange: (e: Event) => set(row, { ticked: (e.target as HTMLInputElement).checked }) })),
        h('td', null, row.label, h('span', { class: 'pay-sub' }, [row.payments ? plural(row.payments, 'payment') : null, c.ticked && row.payments ? null : row.why].filter(Boolean).join('. '))),
        h('td', { class: 'num' }, moneyCell(row.current, 2)),
        h('td', { class: 'num' }, moneyCell(row.amount, 2)),
        h('td', { class: 'how' }, row.current
          ? h('select', { 'aria-label': `What to do with ${what}`, onchange: (e: Event) => set(row, { mode: (e.target as HTMLSelectElement).value as FillMode, ticked: true }) },
            h('option', { value: 'replace', selected: c.mode === 'replace' }, 'Replace the figure'),
            h('option', { value: 'add', selected: c.mode === 'add' }, row.inside ? 'Update this file’s part' : 'Add to the figure'))
          : 'Fill the empty cell'),
        h('td', { class: 'num strong' }, moneyCell(c.ticked ? after(row, c.mode) : row.current, 2)));
    }))));
}

// ---------- the page ----------

export function fillScreen(d: TransactionsDataset, rerender: () => void): HTMLElement {
  const pack = app.state.pack;
  const back = h('a', { class: 'button small', href: `#/imports/${encodeURIComponent(d.id)}` }, 'Back to the imported file');
  const title = 'Fill the Monthly tracker';
  if (!pack || fillProblem(pack, d)) return page(title, back, fillCard(d));

  const reused = reuseMatches(pack, d, lists());
  // An AI judges the wording better, where there is one to ask.
  if (suggestLines(pack, d, lists(), !reader()) + reused) void saveDatasets(app.state.datasets);
  if (onOpen.delete(d.id)) queueMicrotask(() => void matchPayments(d, rerender));

  const groups = paymentGroups(pack, d, app.state.bills);
  const undecided = groups.filter((g) => g.line === undefined);
  const months = planFill(pack, d, lists());
  const rows = months.flatMap((m) => m.rows);
  const ticked = rows.map((row) => ({ row, ...chosen(d, row) })).filter((x) => x.ticked);
  const outside = d.rows.length - d.rows.filter((t) => pack.months.some((m) => t.date.startsWith(m.month))).length;
  const balances = checkBalances(d.rows);
  const shared = sharedLines(d, lists());

  const balanceNote = !balances.checked
    ? note('This file shows no running balance, so its amounts cannot be checked against one. Compare them with the original.')
    : balances.breaks.length
      ? note(`The running balance does not follow the amounts on ${balances.breaks.length} of ${plural(balances.checked, 'line')} (first on ${day(balances.breaks[0]!.date)}: ${balances.breaks[0]!.description || 'no description'}). A figure may have been misread or a line may be missing. On a card statement, where the balance is what you owe, this is normal.`, 'warn')
      : note(`The amounts add up: the running balance was followed over ${plural(balances.checked, 'line')} without a gap.`);

  const fill = async () => {
    if (app.dirty) { toast('Save or discard your unsaved changes first (yellow bar on the Monthly tracker or Outlook page).', 'error'); return; }
    const before = structuredClone(pack);
    applyFill(pack, d, lists(), ticked);
    for (const k of [...choices.keys()]) if (k.startsWith(`${d.id}|`)) choices.delete(k);
    const summary = `Filled ${plural(ticked.length, 'figure')} in the Monthly tracker from “${d.name}”`;
    await addLog({ kind: 'edit', summary: `Monthly tracker before filling it from “${d.name}” (kept so you can restore it)`, packSnapshot: before });
    await persist({ kind: 'edit', summary, packSnapshot: structuredClone(pack) });
    toast(`${summary}. The version before is under Data & settings, History.`);
    location.hash = '#/monthly';
  };

  return page(title, back,
    card(d.name,
      h('p', null, `${plural(inTracker(pack, d).length, 'payment')} in the months of your tracker (${trackerMonths(pack)}).${outside ? ` ${plural(outside, 'line')} from other months ${outside === 1 ? 'is' : 'are'} left out.` : ''}`),
      balanceNote,
      shared ? note(`${plural(shared.count, 'line')} of this file ${shared.count === 1 ? 'is' : 'are'} also in “${shared.name}”. If both come from the same account, fill the tracker from only one of them, or the amounts are counted twice.`, 'warn') : null),
    d.noticed?.points.length ? card(`What ${readerName(d.noticed.model)} noticed`,
      h('ul', { class: 'noticed' }, d.noticed.points.map((p) => h('li', null, p))),
      note(`Written by ${readerLabel(d.noticed.model)} from the payments of this file only. Check against the original before acting on it.`)) : null,
    card('1. Which line does each payment belong to?',
      matchBlock(d, undecided.length, rerender),
      paymentsTable(d, pack, groups, rerender)),
    card('2. What goes into the tracker',
      note('These are amounts paid and received, GST included. If your tracker counts invoices when they are issued, or leaves GST out, the figures will differ.'),
      ...months.flatMap((m) => [
        h('h3', { class: 'fill-month' }, monthLabel(m.month), m.closed ? ' (closed)' : ''),
        m.rows.length ? figuresTable(d, m.rows, rerender) : h('p', { class: 'muted' }, 'No payment has a line yet.'),
        m.undecided || m.leftOut ? h('p', { class: 'muted small-print fill-after' }, [
          m.undecided ? `${plural(m.undecided, 'payment')} without a line ${m.undecided === 1 ? 'is' : 'are'} not counted.` : null,
          m.leftOut ? `${plural(m.leftOut, 'payment')} left out as not income or a cost.` : null].filter(Boolean).join(' ')) : null,
      ]),
      h('div', { class: 'actions fill-actions' },
        h('button', { class: 'button primary', disabled: !ticked.length || jobs.get(d.id)?.status === 'matching', onclick: () => void fill() }, ticked.length ? `Put ${plural(ticked.length, 'figure')} in the tracker` : 'Nothing ticked'),
        h('a', { class: 'button', href: '#/monthly' }, 'Open the Monthly tracker'))));
}
