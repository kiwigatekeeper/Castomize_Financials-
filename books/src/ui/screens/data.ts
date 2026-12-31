import { setNegativeStyle } from '../../reporting/format';
import { addLog, exportBackup, isBackup, loadLog, restoreBackup, wipeEverything } from '../../store/db';
import { app, boot, persist } from '../app';
import { card, page } from '../components';
import { h, toast } from '../dom';
import { confirmBox, confirmTyped, saveFile } from '../host';
import { words } from '../words';
import { takeFiles } from '../importing';
import { claudeKeyCard } from '../claude-key';
import { freeAiCard } from '../free-ai-card';
import { forgetClaudeKey } from '../../store/claude-settings';
import { forgetFreeAi } from '../../store/free-ai';

/** The two workbooks are imported straight away; any other file goes to "Import a file" to be checked. */
async function importFiles(files: FileList | File[], rerender: () => void): Promise<void> {
  if (await takeFiles(files)) location.hash = '#/imports';
  else rerender();
}

export async function dataScreen(rerender: () => void): Promise<HTMLElement> {
  const input = h('input', {
    type: 'file', accept: '.xlsx,.xlsm,.csv,.txt,.tsv,.pdf,.pptx,.docx,.png,.jpg,.jpeg,.webp,.gif', multiple: true, class: 'visually-hidden', id: 'file-input',
    onchange: (e: Event) => { const t = e.target as HTMLInputElement; if (t.files) void importFiles(t.files, rerender); },
  });
  const drop = h('label', { class: 'drop', for: 'file-input' },
    h('strong', null, 'Drop your files here, or click to choose'),
    h('span', null, words.drop),
    input);
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('over');
    if (e.dataTransfer?.files) void importFiles(e.dataTransfer.files, rerender);
  });

  const loaded = [
    app.state.historical && `Financial statements: ${app.state.historical.sourceName} (${app.state.historical.periods.length} periods)`,
    app.state.pack && `Management pack: ${app.state.pack.sourceName} (${app.state.pack.lines.length} lines, ${app.state.pack.pipeline.deals.length} deals)`,
  ].filter(Boolean) as string[];
  const importWarnings = [...(app.state.historical?.warnings ?? []), ...(app.state.pack?.warnings ?? [])];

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
    card('Import spreadsheets', drop,
      loaded.length ? h('ul', { class: 'loaded' }, loaded.map((l) => h('li', null, '✓ ', l))) : h('p', { class: 'muted' }, 'Nothing loaded yet.'),
      importWarnings.length ? h('details', null, h('summary', null, `${importWarnings.length} import notes`), h('ul', null, importWarnings.map((w) => h('li', null, w)))) : null),
    card('Backup',
      h('p', null, words.backup),
      h('div', { class: 'actions' },
        h('button', {
          class: 'button primary',
          onclick: async () => {
            const backup = await exportBackup();
            await saveFile(`financials-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(backup, null, 2));
          },
        }, 'Download backup'),
        h('label', { class: 'button', for: 'backup-input' }, 'Restore from backup…', backupInput))),
    settings,
    freeAiCard(rerender),
    claudeKeyCard(rerender),
    history,
    card('Danger zone',
      h('p', null, words.erase),
      h('button', {
        class: 'button danger',
        onclick: async () => {
          if (!(await confirmTyped(words.eraseAsk, 'DELETE'))) return;
          await wipeEverything();
          forgetClaudeKey();
          forgetFreeAi();
          await boot();
          toast('Everything erased');
          rerender();
        },
      }, 'Erase all data')));
}
