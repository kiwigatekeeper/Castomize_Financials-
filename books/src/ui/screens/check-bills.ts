import { costText } from '../../import/claude';
import { readerLabel, readerName } from '../../store/reader';
import { app } from '../app';
import { note, page } from '../components';
import { h, toast } from '../dom';
import { billQueue, claudeQueue, queue, type BillDraft } from '../importing';
import { billForm, keep, missing, plural, word } from './bills';

/** The page that checks the bills and receipts found in one file, before they are kept. */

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
