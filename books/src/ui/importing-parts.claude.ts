import { forgetClaudeKey } from '../store/claude-settings';
import { forgetFreeAi } from '../store/free-ai';
import { app } from './app';
import { claudeKeyCard } from './claude-key';
import { card } from './components';
import { h } from './dom';
import { freeAiCard } from './free-ai-card';
import { takeFiles } from './importing';
import { importsScreen as screen } from './screens/imports';
import { words } from './words';

/** The parts that bring files in. See importing-parts.ts, which takes them out of the site. */

export const canImport: boolean = true;
export const importsScreen: (rerender: () => void, param: string) => HTMLElement = screen;

/** The two workbooks are imported straight away; any other file goes to "Import a file" to be checked. */
async function importFiles(files: FileList | File[], rerender: () => void): Promise<void> {
  if (await takeFiles(files)) location.hash = '#/imports';
  else rerender();
}

export function importCard(rerender: () => void): HTMLElement | null {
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
  const { historical, pack } = app.state;
  const loaded = [
    historical && `Financial statements: ${historical.sourceName} (${historical.periods.length} periods)`,
    pack && `Management pack: ${pack.sourceName} (${pack.lines.length} lines, ${pack.pipeline.deals.length} deals)`,
  ].filter(Boolean) as string[];
  const warnings = [...(historical?.warnings ?? []), ...(pack?.warnings ?? [])];
  return card('Import spreadsheets', drop,
    loaded.length ? h('ul', { class: 'loaded' }, loaded.map((l) => h('li', null, '✓ ', l))) : h('p', { class: 'muted' }, 'Nothing loaded yet.'),
    warnings.length ? h('details', null, h('summary', null, `${warnings.length} import notes`), h('ul', null, warnings.map((w) => h('li', null, w)))) : null);
}

export const readerCards = (rerender: () => void): (HTMLElement | null)[] => [freeAiCard(rerender), claudeKeyCard(rerender)];
export function forgetReaders(): void { forgetClaudeKey(); forgetFreeAi(); }
export function tidyUp(): void { /* nothing to tidy */ }
