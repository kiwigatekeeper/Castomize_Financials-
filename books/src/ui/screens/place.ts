import type { About, What } from '../../domain/figures';
import { ABOUTS, WHATS } from '../../domain/figures';
import { usageText } from '../../import/claude';
import { fmtMoney } from '../../reporting/format';
import {
  amountOf, applyPlaces, cell, checkSums, clashOf, counts, fileOf, kindOf, lineIn, packFor, placeOf, setAbout, typed, type PlaceLine, type PlaceTable,
} from '../../reporting/place';
import { reader, readerLabel, readerName } from '../../store/reader';
import { app, companyName, persist } from '../app';
import { card, figureInput, note, page } from '../components';
import { h, toast } from '../dom';
import { claudeQueue, placeQueue, type PlaceDraft } from '../importing';

/**
 * "Where each figure goes": the last look at a financial document before its
 * figures join the statements, this year's figures or the tracker. What is
 * doubtful is in yellow, everything can be changed, and nothing is saved until
 * the button at the end is pressed.
 */

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Files opened for reading, so the original can be put next to the figures. */
const opened = new WeakMap<File, string>();
const linkTo = (f: File) => { let u = opened.get(f); if (!u) opened.set(f, u = URL.createObjectURL(f)); return u; };

function doubtful(t: PlaceTable, l: PlaceLine, period: string): boolean {
  return t.unseen.has(cell(l.id, period)) && !l.derived;
}

function tableCard(d: PlaceDraft, t: PlaceTable, planned: ReturnType<typeof packFor>, rerender: () => void): HTMLElement {
  const books = { set: app.state.historical, pack: app.state.pack ?? planned };
  const set = (change: () => void) => { change(); rerender(); };
  const places = new Map(t.periods.map((p) => [p.key, placeOf(t, p.key, books, d.tables)]));
  const uses = (l: PlaceLine) => [...places.values()].some((x) => counts(t, l, x.to));
  const toTracker = t.about === 'income' && [...places.values()].some((x) => x.to && x.to !== 'statements');
  const foreign = (t.ds.currency ?? 'SGD') !== 'SGD';

  const controls = h('div', { class: 'form-grid wizard-controls' },
    h('label', null, 'This is', h('select', { 'data-key': `${t.ds.id}:about`, onchange: (e: Event) => set(() => setAbout(t, (e.target as HTMLSelectElement).value as About)) },
      ABOUTS.map(([v, label]) => h('option', { value: v, selected: t.about === v }, label)))),
    h('label', null, 'Amounts are printed in', h('select', { 'data-key': `${t.ds.id}:times`, onchange: (e: Event) => set(() => { t.times = Number((e.target as HTMLSelectElement).value); }) },
      ([[1, 'Full amounts'], [1000, 'Thousands'], [1_000_000, 'Millions']] as const).map(([v, label]) => h('option', { value: String(v), selected: t.times === v }, label)))),
    foreign ? h('label', null, `Exchange rate: 1 ${t.ds.currency} in S$`, h('input', {
      inputmode: 'decimal', value: t.rate, placeholder: 'for example 1.30', 'data-key': `${t.ds.id}:rate`,
      onchange: (e: Event) => {
        const v = (e.target as HTMLInputElement).value.trim().replace(',', '.');
        if (v && !(/^\d+(\.\d+)?$/.test(v) && Number(v) > 0)) { toast('Type a rate as a number, such as 1.30', 'error'); return; }
        set(() => { t.rate = v; });
      },
    })) : null);

  const what = (l: PlaceLine) => h('select', {
    'aria-label': `What ${l.label} is`, 'data-key': `${t.ds.id}:${l.id}:what`,
    onchange: (e: Event) => set(() => { l.what = (e.target as HTMLSelectElement).value as What; l.sure = true; l.line = undefined; }),
  }, WHATS.filter((w) => w.about.includes(t.about)).map((w) => h('option', { value: w.code, selected: w.code === l.what }, w.label)));

  const line = (l: PlaceLine) => {
    if (!books.pack || ['total', 'skip', 'tax'].includes(l.what)) return h('td', { class: 'muted' }, l.what === 'tax' ? 'Not in the tracker' : '');
    const now = lineIn(t, l, app.state.pack);
    const mine = app.state.pack?.lines.filter((x) => x.kind === kindOf(l.what)) ?? [];
    const other = app.state.pack?.lines.find((x) => x.id === now && !mine.includes(x));
    return h('td', null, h('select', { 'aria-label': `Tracker line for ${l.label}`, 'data-key': `${t.ds.id}:${l.id}:line`, onchange: (e: Event) => set(() => { l.line = (e.target as HTMLSelectElement).value; }) },
      h('option', { value: 'new', selected: now === 'new' }, 'A new line'),
      [...mine, ...(other ? [other] : [])].map((x) => h('option', { value: x.id, selected: x.id === now }, x.label)),
      h('option', { value: '', selected: now === '' }, 'Leave out')));
  };

  const figure = (l: PlaceLine, p: PlaceTable['periods'][number]) => {
    const v = amountOf(t, l, p.key);
    const place = places.get(p.key)!;
    const clash = counts(t, l, place.to) ? clashOf(t, l, p.key, place.to, app.state.pack) : null;
    const id = cell(l.id, p.key);
    return h('td', { class: `num ${doubtful(t, l, p.key) ? 'doubt' : ''} ${counts(t, l, place.to) && !(clash && !t.replace.has(id)) ? '' : 'unused'}`, title: doubtful(t, l, p.key) ? 'This figure was not found in the text of the document. Compare it with the original.' : undefined },
      l.derived ? h('span', { class: v?.isNegative() ? 'neg' : '' }, v ? fmtMoney(v, { symbol: false }) : '–')
        : figureInput(v ? v.amount.toString() : null, `${l.label}, ${p.label}`, `${t.ds.id}:${id}`, (x) => set(() => typed(t, l, p.key, x)), true),
      clash ? h('label', { class: 'clash' }, h('input', { type: 'checkbox', checked: t.replace.has(id), onchange: (e: Event) => set(() => { if ((e.target as HTMLInputElement).checked) t.replace.add(id); else t.replace.delete(id); }) }), ` Replace ${fmtMoney(clash, { symbol: false })}`) : null);
  };

  const sums = checkSums(t);
  const good = sums.filter((s) => s.ok);
  const bad = sums.filter((s) => !s.ok);
  return card(t.ds.name, controls,
    ...bad.map((s) => note(s.text, 'warn')),
    good.length ? note(good.map((s) => s.text).join(' ')) : null,
    !sums.length && ['income', 'balance', 'cashflow'].includes(t.about) ? note('No total is printed to check these lines against. Compare them with the original.', 'warn') : null,
    h('div', { class: 'table-wrap' }, h('table', { class: 'fill-table place-table' },
      h('thead', null, h('tr', null, h('th', null, 'Line'), h('th', null, 'What it is'), toTracker ? h('th', null, 'Line in this year’s tracker') : null,
        t.periods.map((p) => {
          const place = places.get(p.key)!;
          return h('th', { class: 'num' }, p.label,
            h('select', { 'aria-label': `Where ${p.label} goes`, 'data-key': `${t.ds.id}:${p.key}:to`, onchange: (e: Event) => set(() => { t.chosen[p.key] = (e.target as HTMLSelectElement).value; }) },
              place.options.map(([v, label]) => h('option', { value: v, selected: v === place.to }, label))),
            place.why ? h('div', { class: 'th-sub' }, place.why) : null);
        }))),
      h('tbody', null, t.lines.map((l) => h('tr', { class: `${l.sure ? '' : 'undecided'} ${l.what === 'total' ? 'row-subtotal' : ''} ${uses(l) || l.what === 'total' ? '' : 'not-ticked'}` },
        h('td', null, l.label, l.derived ? h('span', { class: 'pay-sub' }, l.derived) : null, l.sure ? null : h('span', { class: 'pay-sub' }, 'Not certain: check what it is')),
        h('td', null, what(l)),
        toTracker ? line(l) : null,
        t.periods.map((p) => figure(l, p))))))));
}

export function placeScreen(d: PlaceDraft, rerender: () => void, leave: (to: string) => void): HTMLElement {
  const company = companyName() === 'Your company' ? d.company || 'Your company' : companyName();
  const planned = app.state.pack ? null : packFor(d.tables, company);
  const books = { set: app.state.historical, pack: app.state.pack };
  const done = applyPlaces(d.tables, books, planned, company);
  const all = { set: books.set, pack: books.pack ?? planned };
  const kept = d.tables.filter((t) => t.periods.every((p) => !placeOf(t, p.key, all, d.tables).to));
  const doubts = d.tables.reduce((n, t) => n + t.unseen.size, 0);

  const save = async () => {
    if (app.dirty) { toast('Save or discard your unsaved changes first (yellow bar on the Monthly tracker or Outlook page).', 'error'); return; }
    const undo = { historical: app.state.historical, pack: app.state.pack, packImported: app.state.packImported, added: [] as string[] };
    for (const t of d.tables) {
      const file = fileOf(t, all, d.tables);
      const i = app.state.datasets.findIndex((x) => x.id === file.id);
      if (i === -1) { app.state.datasets.push(file); undo.added.push(file.id); } else app.state.datasets[i] = file;
    }
    app.state.historical = done.set;
    app.state.pack = done.pack;
    if (!undo.pack && done.pack) app.state.packImported = structuredClone(done.pack);
    const summary = done.did.length ? `Put the figures of ${d.fileName} in: ${done.did.join('; ')}` : `Kept ${d.fileName} as an imported file`;
    await persist({ kind: 'import', summary, undo });
    toast(done.did.length ? 'Done. To go back, use Undo under Data & settings, History.' : summary);
    leave(done.did.length ? '#/home' : `#/imports/${encodeURIComponent(d.tables[0]!.ds.id)}`);
  };

  const r = d.readBy;
  const usage = r && usageText(r.model, r.inputTokens, r.outputTokens);
  return page('Where each figure goes', null,
    card(null, h('p', { class: 'claude-file' }, h('strong', null, d.fileName),
      d.file ? h('a', { class: 'button small', href: linkTo(d.file), target: '_blank', rel: 'noopener' }, 'Open the original') : null),
      r ? note(`Read by ${readerLabel(r.model)}${usage && !r.model.startsWith('gemma') ? `: ${usage}` : ''}. ${readerName(r.model)} can misread a figure: compare the lines below with the original${doubts ? `, starting with the ${plural(doubts, 'figure')} in yellow that ${doubts === 1 ? 'was' : 'were'} not found in the text of the document` : ''}.`, 'warn') : null,
      d.here ? note('Put together from the text of the PDF, here in your browser: nothing was sent. Check that each figure is under the right heading.', 'warn') : null,
      d.here && d.file ? h('p', { class: 'muted small-print' }, reader()
        ? h('button', { class: 'button small ghost', onclick: () => { placeQueue.splice(placeQueue.indexOf(d), 1); claudeQueue.unshift({ file: d.file!, status: 'waiting' }); rerender(); } }, `Something missing? Read it with ${reader()!.name}`)
        : ['Something missing? The free AI can read it too: connect it under ', h('a', { href: '#/data' }, 'Data & settings'), '.']) : null,
      r?.notes ? note(`${readerName(r.model)}’s note: ${r.notes}`) : null,
      h('p', { class: 'muted small-print' }, 'Amounts are shown in full. Costs are negative. Click a figure to correct it.')),
    ...d.tables.map((t) => tableCard(d, t, planned, rerender)),
    card('When you confirm',
      done.did.length ? h('ul', { class: 'way-out' }, done.did.map((x) => { const [where, ...rest] = x.split(': '); return h('li', null, h('strong', null, `${where}: `), rest.join(': ')); }))
        : h('p', null, 'No figure goes to a section yet. Choose where each period goes, at the top of its column, or keep the document as an imported file.'),
      planned && done.pack ? note(`This starts your figures for ${planned.fiscalYear}: Year to date, Monthly tracker and Outlook.`) : null,
      kept.length && done.did.length ? h('p', { class: 'muted' }, `Kept as an imported file only: ${kept.map((t) => t.ds.name).join(', ')}. You can search its figures and add them to My statements.`) : null,
      h('div', { class: 'actions fill-actions' },
        h('button', { class: 'button primary', onclick: () => void save() }, done.did.length ? 'Confirm and put them in' : 'Keep as an imported file'),
        h('button', { class: 'button', onclick: () => leave('') }, 'Cancel'))));
}
