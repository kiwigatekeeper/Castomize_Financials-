import { CLAUDE_MODELS } from '../import/claude';
import { claudeSettings, forgetClaudeKey, keyProblem, maskKey, saveClaudeSettings } from '../store/claude-settings';
import { card, note } from './components';
import { h, toast } from './dom';
import { confirmBox } from './host';

/** Where the key is added, shown, replaced or forgotten. Used on "Import a file" and on "Data & settings". */
export function claudeKeyCard(changed: () => void, opts: { compact?: boolean } = {}): HTMLElement {
  const s = claudeSettings();
  let replacing = false;

  const modelSelect = () => h('label', null, 'Model',
    h('select', {
      onchange: (e: Event) => {
        try { saveClaudeSettings({ ...claudeSettings(), model: (e.target as HTMLSelectElement).value }); } catch (err) { toast((err as Error).message, 'error'); }
        changed();
      },
    }, CLAUDE_MODELS.map((m) => h('option', { value: m.id, selected: m.id === s.model }, `${m.label}: ${m.hint}`))));

  const keyForm = () => {
    const input = h('input', {
      type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: 'sk-ant-…', 'aria-label': 'Your Claude API key', class: 'key-input',
    });
    const save = () => {
      const problem = keyProblem(input.value);
      if (problem) { toast(problem, 'error'); input.focus(); return; }
      try { saveClaudeSettings({ ...claudeSettings(), key: input.value }); } catch (err) { toast((err as Error).message, 'error'); return; }
      input.value = '';
      toast('Key saved in this browser');
      changed();
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
    return h('div', { class: 'key-form' },
      h('label', null, 'Your Claude API key', input),
      h('button', { class: 'button primary', onclick: save }, 'Save key'));
  };

  const body = h('div', { class: 'claude-key' });
  const fill = () => {
    body.replaceChildren(...[
      s.key && !replacing
        ? h('div', { class: 'key-status' },
          h('span', { class: 'key-dot', 'aria-hidden': 'true' }),
          h('span', null, 'Key saved in this browser: ', h('code', null, maskKey(s.key))),
          h('button', { class: 'button small', onclick: () => { replacing = true; fill(); } }, 'Replace'),
          h('button', {
            class: 'button small ghost',
            onclick: async () => {
              if (!(await confirmBox('Forget the Claude API key in this browser? PDFs and photos can no longer be read until a key is added again.'))) return;
              forgetClaudeKey();
              toast('Key forgotten');
              changed();
            },
          }, 'Forget key'))
        : keyForm(),
      h('div', { class: 'form-grid' }, modelSelect()),
      opts.compact ? null : h('ul', { class: 'small-print key-facts' },
        h('li', null, 'Create a key in the ', h('a', { href: 'https://platform.claude.com/', target: '_blank', rel: 'noopener noreferrer' }, 'Claude Console'), ', under API keys. A key made just for Financials can be revoked there at any time.'),
        h('li', null, 'The key stays in this browser. It is not in backups, not on GitHub and not sent anywhere except to Claude.'),
        h('li', null, 'Only the file you choose is sent, with your company’s name, when you press a button that says so. To match its payments, the names of your Monthly tracker lines are sent too. The figures saved in Financials never leave this browser.'),
        h('li', null, 'Each read is billed to that API account: usually a few cents for a statement. The exact use is shown after each read.')),
    ].filter((x): x is HTMLDivElement | HTMLUListElement => x !== null));
  };
  fill();
  return card('Optional: read documents with Claude (paid)', body,
    s.key ? null : note('You don’t need this. The free AI above reads the same documents; Claude is more careful, and is billed to your own Claude API account.'));
}
