import type { Bill } from '../../domain/datasets';
import { Money } from '../../domain/money';
import { costText } from '../../import/claude';
import { readerLabel, readerName } from '../../store/reader';
import {
  allPayments, candidates, duplicateOf, matchBills, paymentFor, setLine, settle, statusOf, takenBy, usualLine, withoutBill,
  type BillStatus, type Payment, type Payments,
} from '../../reporting/bills';
import { CURRENCIES, fmtMoney, inCurrency } from '../../reporting/format';
import { addLog, saveBills } from '../../store/db';
import { app } from '../app';
import { card, emptyState, kpi, note, page, parseFigure } from '../components';
import { h, toast } from '../dom';
import { confirmBox } from '../host';
import { billQueue, claudeQueue, newBill, queue, type BillDraft } from '../importing';

/**
 * "Bills & receipts": what was bought, from whom, and which bank payment settled
 * it. Bills never add an amount to the tracker (the payment does that); they say
 * what a payment was for, what is still to pay, and which payments have no proof.
 */

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-SG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const today = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD, local
const money = (amount: string | Money, currency = 'SGD') => inCurrency(fmtMoney(typeof amount === 'string' ? Money.of(amount) : amount, { decimals: 2 }), currency);
const word = (b: Bill) => (b.type === 'bill' ? 'bill' : 'receipt');
const save = () => saveBills(app.state.bills, app.state.datasets);

// ---------- the form (checking, editing and typing in) ----------

const NOT_COUNTED = '-';

function lineSelect(line: string | null | undefined, label: string, choose: (line: string | null | undefined) => void): HTMLSelectElement | null {
  const costs = app.state.pack?.lines.filter((l) => l.kind === 'cost') ?? [];
  if (!costs.length) return null;
  const known = line === null || costs.some((l) => l.id === line);
  const value = !known ? '' : line === null ? NOT_COUNTED : line!;
  return h('select', { 'aria-label': label, onchange: (e: Event) => { const v = (e.target as HTMLSelectElement).value; choose(v === '' ? undefined : v === NOT_COUNTED ? null : v); } },
    h('option', { value: '', selected: value === '' }, 'Choose a line'),
    h('option', { value: NOT_COUNTED, selected: value === NOT_COUNTED }, 'Not a cost'),
    costs.map((l) => h('option', { value: l.id, selected: value === l.id }, l.label)));
}

/**
 * The fields of one bill. They write straight into it; only the choice "receipt or
 * bill" redraws the page, so moving from box to box never loses the cursor.
 */
function billForm(b: Bill, others: Bill[], rerender: () => void): HTMLElement {
  const twinNote = h('div', { 'aria-live': 'polite' });
  const changed = () => {
    const twin = b.supplier && b.date && b.total ? duplicateOf(b, others) : null;
    twinNote.replaceChildren(...(twin ? [note(`You already have a ${word(twin)} from ${twin.supplier}, ${day(twin.date)}, ${money(twin.total, twin.currency)}. If this is the same document, leave it out.`, 'warn')] : []));
  };
  changed();
  const text = (label: string, value: string, max: number, set: (v: string) => void, wide = false) =>
    h('label', { class: wide ? 'wide' : '' }, label, h('input', { value, maxlength: max, onchange: (e: Event) => { set((e.target as HTMLInputElement).value.trim()); changed(); } }));
  const date = (label: string, value: string | null, set: (v: string) => void) =>
    h('label', null, label, h('input', { type: 'date', value: value ?? '', onchange: (e: Event) => { set((e.target as HTMLInputElement).value); changed(); } }));
  const figure = (label: string, value: string | null, set: (v: string | null) => void) =>
    h('label', null, label, h('input', {
      class: 'num-input', inputmode: 'decimal', value: value ?? '',
      onchange: (e: Event) => {
        const input = e.target as HTMLInputElement;
        const v = parseFigure(input.value);
        if (v === 'bad') { toast('Please type a number, for example 125.50', 'error'); input.value = ''; set(null); return; }
        input.value = v ?? '';
        set(v); changed();
      },
    }));
  const codes = [...new Set([...Object.keys(CURRENCIES), b.currency])];
  const line = lineSelect(b.line, 'Line in the tracker', (v) => { if (v === undefined) delete b.line; else b.line = v; });
  return h('div', { class: 'stack' }, twinNote, h('div', { class: 'form-grid' },
    h('label', null, 'This is', h('select', { 'data-key': `type-${b.id}`, onchange: (e: Event) => { b.type = (e.target as HTMLSelectElement).value as Bill['type']; rerender(); } },
      h('option', { value: 'receipt', selected: b.type === 'receipt' }, 'A receipt (already paid)'),
      h('option', { value: 'bill', selected: b.type === 'bill' }, 'A bill (asks for payment)'))),
    text('Supplier', b.supplier, 80, (v) => {
      b.supplier = v;
      const usual = b.line === undefined ? usualLine(v, app.state.bills) : undefined;
      if (usual !== undefined) { b.line = usual; if (line) line.value = usual ?? NOT_COUNTED; }
    }),
    date('Date', b.date, (v) => { b.date = v; }),
    b.type === 'bill' ? date('To pay by (optional)', b.due, (v) => { b.due = v || null; }) : null,
    figure('Total, tax included', b.total, (v) => { b.total = v ?? ''; }),
    figure('GST in it (optional)', b.gst, (v) => { b.gst = v; }),
    h('label', null, 'Currency', h('select', { onchange: (e: Event) => { b.currency = (e.target as HTMLSelectElement).value; changed(); } }, codes.map((c) => h('option', { value: c, selected: c === b.currency }, c)))),
    text('Number (optional)', b.number, 40, (v) => { b.number = v; }),
    text('What for (optional)', b.what, 120, (v) => { b.what = v; }),
    line ? h('label', null, 'Line in the tracker', line) : null));
}

function missing(b: Bill): string | null {
  if (!b.supplier) return 'Type the supplier’s name first.';
  if (!b.date) return 'Choose the date first.';
  if (!b.total || Money.of(b.total).isZero()) return 'Type the total first.';
  return null;
}

/** Keeps new or changed bills, looks for their payments, and says what happened. */
async function keep(bills: Bill[], from: string | null): Promise<void> {
  for (const b of bills) if (!app.state.bills.includes(b)) app.state.bills.push(b);
  const matched = matchBills(app.state.bills, allPayments(app.state.datasets)).filter((b) => bills.includes(b)).length;
  await save();
  const what = bills.length === 1 ? `${bills[0]!.supplier}, ${money(bills[0]!.total, bills[0]!.currency)}` : `${bills.length} bills and receipts`;
  await addLog({ kind: from ? 'import' : 'edit', summary: `Kept ${what}${from ? ` from ${from}` : ''}` });
  toast(`Kept ${what}.${matched ? ` ${matched === 1 && bills.length === 1 ? 'Its payment was' : `${plural(matched, 'payment')} were`} found in your statements.` : ''}`);
}

// ---------- checking what Claude read (shown on "Import a file") ----------

export function checkBills(d: BillDraft, rerender: () => void): HTMLElement {
  const r = d.readBy;
  const cost = r ? costText(r.model, r.inputTokens, r.outputTokens) : null;
  const done = () => {
    if (d.picture) URL.revokeObjectURL(d.picture);
    billQueue.splice(billQueue.indexOf(d), 1);
  };
  const others = queue.length + billQueue.length - 1 + claudeQueue.length;
  const one = d.bills.length === 1;
  return page(d.readHere?.typed ? 'Type it in' : one ? `Check the ${word(d.bills[0]!)}` : `Check ${d.bills.length} bills and receipts`, null,
    h('div', { class: 'card' },
      h('h2', null, d.fileName),
      r ? note(`Read by ${readerLabel(r.model)}${cost ? ` (${cost})` : ''}. Compare with the original before keeping it: ${readerName(r.model)} can misread a figure.`, 'warn') : null,
      d.readHere ? note(d.readHere.typed ? 'Copy what the document says into the boxes below.' : 'Filled in from the text of the PDF, here in your browser. Compare each box with the original, and correct what is wrong.', d.readHere.typed ? undefined : 'warn') : null,
      r?.notes ? note(`${readerName(r.model)}’s note: ${r.notes}`) : null,
      d.picture ? d.fileName.toLowerCase().endsWith('.pdf')
        ? h('div', { class: 'bill-page', tabindex: '0' }, h('img', { src: d.picture, alt: `First page of ${d.fileName}` }))
        : h('img', { class: 'bill-picture', src: d.picture, alt: `The photo ${d.fileName}` }) : null),
    ...d.bills.map((b, i) => h('div', { class: 'card' },
      one ? null : h('h2', null, `${i + 1} of ${d.bills.length}`),
      billForm(b, [...app.state.bills, ...d.bills.slice(0, i)], rerender),
      one ? null : h('div', { class: 'actions fill-actions' }, h('button', { class: 'button small ghost', onclick: () => { d.bills.splice(i, 1); rerender(); } }, 'Leave this one out')))),
    h('div', { class: 'actions' },
      h('button', {
        class: 'button primary',
        onclick: async () => {
          const problem = d.bills.map(missing).find(Boolean);
          if (problem) { toast(problem, 'error'); return; }
          await keep(d.bills, d.fileName);
          done();
          if (queue.length || billQueue.length || claudeQueue.length) rerender(); else location.hash = '#/bills';
        },
      }, one ? `Keep this ${word(d.bills[0]!)}` : `Keep these ${d.bills.length}`),
      h('button', { class: 'button', onclick: () => { done(); rerender(); } }, 'Cancel'),
      others > 0 ? h('span', { class: 'muted' }, `Then ${plural(others, 'more file')}.`) : null));
}

// ---------- one bill: typing it in, or changing it ----------

let typed: Bill | null = null;

function editScreen(id: string, rerender: () => void): HTMLElement {
  const stored = app.state.bills.find((b) => b.id === id);
  if (id !== 'new' && !stored) return page('Not found', null, emptyState('This bill or receipt is not here', 'It may have been deleted.', { label: 'Bills & receipts', href: '#/bills' }));
  // Changes are made on a copy, so leaving the page without saving changes nothing.
  if (!typed || (id === 'new' ? app.state.bills.some((b) => b.id === typed!.id) : typed.id !== id)) typed = stored ? structuredClone(stored) : newBill({ date: today() });
  const b = typed;
  return page(stored ? b.supplier : 'Add a bill or receipt', h('a', { class: 'button small', href: '#/bills', onclick: () => { typed = null; } }, 'All bills & receipts'),
    card(null,
      b.source ? h('p', { class: 'muted' }, `Read from ${b.source}`) : null,
      billForm(b, app.state.bills, rerender),
      h('div', { class: 'actions fill-actions' },
        h('button', {
          class: 'button primary',
          onclick: async () => {
            const problem = missing(b);
            if (problem) { toast(problem, 'error'); return; }
            if (b.type === 'receipt') b.due = null;
            if (stored) {
              const payment = paymentFor(stored, allPayments(app.state.datasets));
              for (const k of Object.keys(stored)) delete (stored as unknown as Record<string, unknown>)[k];
              Object.assign(stored, b);
              if (payment) setLine(stored, b.line, payment);
            }
            await keep([stored ?? b], null);
            typed = null;
            location.hash = '#/bills';
          },
        }, 'Save'),
        stored ? h('button', {
          class: 'button danger',
          onclick: async () => {
            if (!(await confirmBox(`Delete the ${word(b)} from ${b.supplier}? The bank payment stays.`))) return;
            app.state.bills = app.state.bills.filter((x) => x !== stored);
            await save();
            await addLog({ kind: 'edit', summary: `Deleted the ${word(b)} from ${b.supplier}, ${money(b.total, b.currency)}` });
            typed = null;
            toast('Deleted');
            location.hash = '#/bills';
          },
        }, 'Delete') : null)));
}

// ---------- the list ----------

const STATUS: Record<BillStatus, { label: string; tone: string }> = {
  paid: { label: 'Paid', tone: 'ok' },
  other: { label: 'Paid another way', tone: 'ok' },
  overdue: { label: 'Overdue', tone: 'error' },
  'to-pay': { label: 'To pay', tone: 'warn' },
  'not-found': { label: 'No payment found', tone: 'info' },
};

type Filter = 'all' | 'open' | 'missing' | 'paid';
const FILTERS: [Filter, string, BillStatus[]][] = [
  ['all', 'All', ['paid', 'other', 'overdue', 'to-pay', 'not-found']],
  ['open', 'To pay', ['overdue', 'to-pay']],
  ['missing', 'No payment found', ['not-found']],
  ['paid', 'Paid', ['paid', 'other']],
];
let filter: Filter = 'all';
let allUnproved = false;
/** A long list is drawn a part at a time, so the page opens at once with years of receipts. */
const PART = 100;
let part = PART;

function paymentCell(b: Bill, status: BillStatus, payments: Payments, taken: Set<string>, rerender: () => void): HTMLElement {
  const found = paymentFor(b, payments);
  const options = candidates(b, payments, taken).slice(0, 12);
  const best = !b.paid && options[0]?.exact ? options[0].payment : null;
  const describe = (p: Payment) => `${day(p.row.date)}, ${p.row.description || 'no description'}, ${money(p.row.amount, p.file.currency)}`;
  const set = async (v: string) => {
    delete b.paid;
    if (v === 'other' || v === 'no') b.paid = { how: v };
    else { const p = payments.get(v); if (p) settle(b, p); }
    await save();
    rerender();
  };
  const paidKey = found?.key ?? '';
  const differs = found && ((found.file.currency ?? 'SGD') !== b.currency || !Money.of(found.row.amount).negated().equals(Money.of(b.total)));
  return h('div', { class: 'bill-payment' },
    h('span', { class: `pill pill-${STATUS[status].tone}` }, STATUS[status].label),
    status === 'to-pay' || status === 'overdue' ? h('span', { class: 'pay-sub' }, b.due ? `By ${day(b.due)}` : 'No due date') : null,
    found ? h('span', { class: 'pay-sub' }, `${day(found.row.date)}, ${found.row.description || 'no description'} (${found.file.name})`) : null,
    differs ? h('span', { class: 'pay-sub' }, `The payment was ${money(Money.of(found.row.amount).abs(), found.file.currency)}`) : null,
    best ? h('div', { class: 'bill-ask' }, h('span', null, `Is it this payment? ${describe(best)}`), h('button', { class: 'button small', 'aria-label': `Yes, ${describe(best)} paid ${b.supplier}`, onclick: () => void set(best.key) }, 'Yes')) : null,
    h('select', { 'aria-label': `Payment of ${b.supplier}, ${day(b.date)}`, onchange: (e: Event) => void set((e.target as HTMLSelectElement).value) },
      h('option', { value: '', selected: !b.paid }, 'Look for the payment'),
      found && !options.some((c) => c.payment.key === paidKey) ? h('option', { value: paidKey, selected: true }, describe(found)) : null,
      options.map((c) => h('option', { value: c.payment.key, selected: c.payment.key === paidKey }, describe(c.payment))),
      h('option', { value: 'other', selected: b.paid?.how === 'other' }, 'Paid another way (cash, personal card)'),
      h('option', { value: 'no', selected: b.paid?.how === 'no' }, b.type === 'bill' ? 'Not paid yet' : 'None of these')));
}

export function billsScreen(rerender: () => void, param = ''): HTMLElement {
  if (param) return editScreen(param, rerender);
  typed = null;
  const bills = app.state.bills;
  const payments = allPayments(app.state.datasets);
  if (matchBills(bills, payments).length) void save();

  const actions = [
    h('a', { class: 'button small primary', href: '#/imports' }, 'Add from a file'),
    h('a', { class: 'button small', href: '#/bills/new' }, 'Type one in')];
  const unproved = withoutBill(bills, payments);
  const unprovedCard = unproved.length ? card('Payments without a bill or receipt',
    h('p', null, `${plural(unproved.length, 'payment')} in your statements ${unproved.length === 1 ? 'has' : 'have'} no bill or receipt here. Salaries and bank fees usually have none; for the rest, the document is your proof of the cost.`),
    h('div', { class: 'table-wrap' }, h('table', null,
      h('thead', null, h('tr', null, h('th', null, 'Date'), h('th', null, 'Payment'), h('th', null, 'Statement'), h('th', { class: 'num' }, 'Amount'))),
      h('tbody', null, unproved.slice(0, allUnproved ? 2000 : 8).map((p) => h('tr', null, h('td', null, day(p.row.date)), h('td', null, p.row.description || 'No description'), h('td', null, p.file.name), h('td', { class: 'num' }, money(p.row.amount, p.file.currency))))))),
    unproved.length > 8 ? h('div', { class: 'actions fill-actions' }, h('button', { class: 'button small', onclick: () => { allUnproved = !allUnproved; rerender(); } }, allUnproved ? 'Show fewer' : `Show all ${unproved.length}`)) : null) : null;

  if (!bills.length) {
    return page('Bills & receipts', actions,
      emptyState('No bill or receipt yet', 'Drop a PDF or a photo on Import a file: it is read, and Financials looks for the bank payment behind it.', { label: 'Import a file', href: '#/imports' }),
      unprovedCard);
  }

  const now = today();
  const rows = [...bills].map((bill) => ({ bill, status: statusOf(bill, payments, now) }))
    .sort((a, b) => b.bill.date.localeCompare(a.bill.date) || b.bill.addedAt.localeCompare(a.bill.addedAt));
  const sum = (statuses: BillStatus[]) => {
    const mine = rows.filter((r) => statuses.includes(r.status));
    const foreign = mine.filter((r) => r.bill.currency !== 'SGD').length;
    return {
      count: mine.length,
      text: money(Money.sum(mine.filter((r) => r.bill.currency === 'SGD').map((r) => Money.of(r.bill.total)))),
      note: `${plural(mine.length, 'bill')}${foreign ? `, ${foreign} in another currency not added` : ''}`,
    };
  };
  const open = sum(['to-pay', 'overdue']);
  const overdue = sum(['overdue']);
  const missingCount = rows.filter((r) => r.status === 'not-found').length;
  const shown = rows.filter((r) => FILTERS.find(([f]) => f === filter)![2].includes(r.status));
  const taken = takenBy(bills);
  const withLines = Boolean(app.state.pack?.lines.some((l) => l.kind === 'cost'));

  return page('Bills & receipts', actions,
    h('div', { class: 'kpis' },
      kpi('To pay', open.text, `${open.note}${overdue.count ? ', late ones included' : ''}`),
      kpi('Overdue', overdue.text, overdue.count ? overdue.note : 'nothing late', overdue.count ? 'bad' : 'good'),
      kpi('No payment found', String(missingCount), 'receipts not in a statement yet'),
      kpi('Without proof', String(unproved.length), 'payments with no bill or receipt')),
    card(null,
      h('div', { class: 'toolbar' }, h('div', { class: 'tabs', role: 'tablist' }, FILTERS.map(([f, label, statuses]) =>
        h('button', { role: 'tab', class: `tab ${filter === f ? 'active' : ''}`, 'aria-selected': String(filter === f), onclick: () => { filter = f; part = PART; rerender(); } }, `${label} (${rows.filter((r) => statuses.includes(r.status)).length})`)))),
      shown.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'fill-table bill-table' },
        h('thead', null, h('tr', null, h('th', null, 'From'), h('th', { class: 'num' }, 'Total'), withLines ? h('th', null, 'Line in the tracker') : null, h('th', null, 'Payment'))),
        h('tbody', null, shown.slice(0, part).map(({ bill: b, status }) => h('tr', null,
          h('td', null, h('a', { class: 'strong', href: `#/bills/${encodeURIComponent(b.id)}`, title: 'Open to change or delete' }, b.supplier),
            h('span', { class: 'pay-sub' }, [day(b.date), word(b) + (b.number ? ` ${b.number}` : '')].join(', ')),
            b.what ? h('span', { class: 'pay-sub' }, b.what) : null),
          h('td', { class: 'num' }, money(b.total, b.currency), b.gst ? h('span', { class: 'pay-sub' }, `GST ${money(b.gst, b.currency)}`) : null),
          withLines ? h('td', null, lineSelect(b.line, `Line for ${b.supplier}, ${day(b.date)}`, (v) => { setLine(b, v, paymentFor(b, payments)); void save().then(rerender); })) : null,
          h('td', null, paymentCell(b, status, payments, taken, rerender))))))) : h('p', { class: 'muted' }, 'Nothing here.'),
      shown.length > part ? h('div', { class: 'actions fill-actions' }, h('button', { class: 'button small', onclick: () => { part += PART; rerender(); } }, `Show ${Math.min(PART, shown.length - part)} more`), h('span', { class: 'muted' }, `${part} of ${shown.length} shown, newest first`)) : null,
      note('Bills and receipts do not add amounts to the Monthly tracker: the bank payment does, so nothing is counted twice. Something paid in cash or with a personal card is in no statement, so type it in the tracker yourself if it is a company cost.')),
    unprovedCard);
}
