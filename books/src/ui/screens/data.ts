import { setNegativeStyle } from '../../reporting/format';
import { addLog, exportBackup, exportOwnFigures, hasOwnFigures, isBackup, loadLog, restoreBackup, wipeEverything, type Backup } from '../../store/db';
import { privateLink } from '../../store/lock';
import { forgetDevice, linkInUse } from '../../store/published';
import { app, boot, persist } from '../app';
import { card, page } from '../components';
import { h, toast } from '../dom';
import { confirmBox, confirmTyped, saveFile } from '../host';
import { canImport, forgetReaders, importCard, readerCards } from '../importing-parts';
import { longDay } from '../shell';
import { words } from '../words';
import { describe } from './document';

const saveBackup = (backup: Backup, name = 'financials-backup') => saveFile(`${name}-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(backup, null, 2));

/** The documents the figures were read from. */
function documentsCard(): HTMLElement | null {
  const all = app.state.datasets;
  if (!all.length) return null;
  return card('Documents behind these figures',
    h('ul', { class: 'file-list' }, all.map((d) => h('li', null,
      h('div', { class: 'file-main' },
        h('a', { class: 'file-name', href: `#/imports/${encodeURIComponent(d.id)}` }, d.name),
        h('span', { class: 'muted' }, describe(d))),
      h('div', { class: 'actions' }, h('a', { class: 'button small', href: `#/imports/${encodeURIComponent(d.id)}` }, 'Open'))))));
}

/** With published figures: what they are, where they come from, and this device. */
async function publishedScreen(): Promise<HTMLElement> {
  const link = linkInUse();
  const log = await loadLog();
  return page('Data & settings', null,
    card('About these figures',
      h('p', null, `Updated on ${longDay(app.published!)}. They are for reading: you can search them, open the detail behind each one, and export a PDF.`),
      h('div', { class: 'actions' },
        h('a', { class: 'button primary', href: '#/report' }, 'Export PDF'),
        h('button', { class: 'button', onclick: async () => saveBackup(await exportBackup()) }, 'Download backup'))),
    link ? card('Share',
      h('p', null, 'Whoever has the private link sees every figure here. Send it only to people who should.'),
      h('div', { class: 'actions' }, h('button', {
        class: 'button',
        onclick: async () => {
          try { await navigator.clipboard.writeText(privateLink(location.href, link)); toast('Private link copied'); } catch { toast('Could not copy the link here. Use the one you were given.', 'error'); }
        },
      }, 'Copy the private link'))) : null,
    documentsCard(),
    log.length ? card('Updates', h('ol', { class: 'history' }, log.slice(0, 60).map((e) => h('li', null, h('time', null, longDay(e.at)), h('span', null, e.summary))))) : null,
    card('This device',
      h('p', null, 'This device remembers the private link. Forget it before someone else uses this device.'),
      h('div', { class: 'actions' }, h('button', { class: 'button', onclick: async () => { await forgetDevice(); location.hash = '#/home'; location.reload(); } }, 'Forget the link'))),
    await hasOwnFigures() ? card('Older figures in this browser',
      h('p', null, 'This browser still holds figures saved here before the published ones. They are not shown any more, and nothing in them was changed.'),
      h('div', { class: 'actions' }, h('button', { class: 'button', onclick: async () => saveBackup(await exportOwnFigures(), 'financials-older-figures') }, 'Download them'))) : null);
}

export async function dataScreen(rerender: () => void): Promise<HTMLElement> {
  if (app.published) return publishedScreen();

  const s = app.state.settings;
  const settings = card('Settings',
    h('div', { class: 'form-grid' },
      h('label', null, 'Negative numbers',
        h('select', {
          onchange: async (e: Event) => {
            s.negativeStyle = (e.target as HTMLSelectElement).value as 'minus' | 'parens';
            setNegativeStyle(s.negativeStyle);
            await persist({ kind: 'settings', summary: `Negative numbers shown as ${s.negativeStyle === 'parens' ? '(1,000)' : '−1,000'}` });
          },
        },
          h('option', { value: 'parens', selected: s.negativeStyle === 'parens' }, '(1,000)'),
          h('option', { value: 'minus', selected: s.negativeStyle === 'minus' }, '−1,000'))),
      h('label', null, 'Decimals in tables',
        h('select', {
          onchange: async (e: Event) => {
            s.tableDecimals = Number((e.target as HTMLSelectElement).value) as 0 | 2;
            await persist({ kind: 'settings', summary: `Tables show ${s.tableDecimals} decimals` });
          },
        },
          h('option', { value: '0', selected: s.tableDecimals === 0 }, 'Whole dollars'),
          h('option', { value: '2', selected: s.tableDecimals === 2 }, 'Cents'))),
      h('label', null, 'Lock date (no posting on or before)',
        h('input', {
          type: 'date', value: s.lockDate ?? '',
          onchange: async (e: Event) => {
            s.lockDate = (e.target as HTMLInputElement).value || null;
            await persist({ kind: 'settings', summary: s.lockDate ? `Financials locked up to ${s.lockDate}` : 'Lock date removed' });
            toast(s.lockDate ? `Locked up to ${s.lockDate}` : 'Lock date removed');
          },
        }))));

  const backupInput = h('input', {
    type: 'file', accept: '.json', class: 'visually-hidden', id: 'backup-input',
    onchange: async (e: Event) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      try {
        const data: unknown = JSON.parse(await file.text());
        if (!isBackup(data)) throw new Error('This is not a Financials backup file.');
        if (!(await confirmTyped(words.restore, 'RESTORE'))) return;
        await restoreBackup(data);
        await boot();
        toast('Backup restored');
        rerender();
      } catch (err) {
        toast((err as Error).message, 'error');
      }
    },
  });

  const log = await loadLog();
  const history = card('History',
    log.length === 0 ? h('p', { class: 'muted' }, 'Nothing yet.') :
    h('ol', { class: 'history' }, log.slice(0, 60).map((entry) => h('li', null,
      h('time', null, new Date(entry.at).toLocaleString()),
      h('span', null, entry.summary),
      entry.packSnapshot ? h('button', {
        class: 'button small',
        onclick: async () => {
          if (!(await confirmBox('Restore these assumptions? Your current ones are kept in History first.'))) return;
          await addLog({ kind: 'edit', summary: 'Assumptions before restoring an older version', packSnapshot: app.state.pack ?? undefined });
          app.state.pack = structuredClone(entry.packSnapshot!);
          await persist({ kind: 'restore', summary: `Restored assumptions saved ${new Date(entry.at).toLocaleString()}` });
          toast('Version restored');
          rerender();
        },
      }, 'Restore') : null,
      entry.undo ? h('button', {
        class: 'button small',
        onclick: async () => {
          if (!(await confirmBox('Take these figures out again? Your statements and this year’s figures go back to what they were just before, so any change made after it is undone too.'))) return;
          const { historical, pack, packImported, added } = structuredClone(entry.undo!);
          Object.assign(app.state, { historical, pack, packImported, datasets: app.state.datasets.filter((d) => !added.includes(d.id)) });
          await persist({ kind: 'restore', summary: `Undid: ${entry.summary}` });
          toast('Figures taken out');
          rerender();
        },
      }, 'Undo') : null,
      entry.historicalSnapshot ? h('button', {
        class: 'button small',
        onclick: async () => {
          if (!(await confirmBox('Put the financial statements back as they were just before this change? Any change made after it is undone too.'))) return;
          app.state.historical = structuredClone(entry.historicalSnapshot!);
          await persist({ kind: 'restore', summary: `Undid: ${entry.summary}` });
          toast('Change undone');
          rerender();
        },
      }, 'Undo') : null))));

  return page('Data & settings', null,
    importCard(rerender),
    card('Backup',
      h('p', null, words.backup),
      h('div', { class: 'actions' },
        h('button', {
          class: 'button primary',
          onclick: async () => saveBackup(await exportBackup()),
        }, 'Download backup'),
        h('label', { class: 'button', for: 'backup-input' }, 'Restore from backup…', backupInput))),
    settings,
    ...readerCards(rerender),
    canImport ? null : documentsCard(),
    history,
    card('Danger zone',
      h('p', null, words.erase),
      h('button', {
        class: 'button danger',
        onclick: async () => {
          if (!(await confirmTyped(words.eraseAsk, 'DELETE'))) return;
          await wipeEverything();
          forgetReaders();
          await boot();
          toast('Everything erased');
          rerender();
        },
      }, 'Erase all data')));
}
