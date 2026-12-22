import { CLAUDE_MODELS, DEFAULT_MODEL } from '../import/claude';

/**
 * The Claude API key and model choice. Kept in this browser's local storage,
 * apart from the books themselves, so it is never part of a backup file, never
 * in the published code and never sent anywhere except to the Claude API.
 */

const KEY = 'books.claude';

export interface ClaudeSettings { key: string; model: string }

export function claudeSettings(): ClaudeSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<ClaudeSettings> | null;
    const model = CLAUDE_MODELS.some((m) => m.id === saved?.model) ? saved!.model! : DEFAULT_MODEL;
    return { key: typeof saved?.key === 'string' ? saved.key : '', model };
  } catch {
    return { key: '', model: DEFAULT_MODEL };
  }
}

export function saveClaudeSettings(s: ClaudeSettings): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ key: s.key.trim(), model: s.model }));
  } catch {
    throw new Error('This browser does not allow saving the key here (a private window, perhaps).');
  }
}

export function forgetClaudeKey(): void {
  try {
    const s = claudeSettings();
    localStorage.setItem(KEY, JSON.stringify({ key: '', model: s.model }));
  } catch { /* nothing was stored */ }
}

/** "sk-ant-…1a2b": enough to recognise the key, not enough to use it. */
export const maskKey = (k: string) => (k.length > 12 ? `${k.slice(0, 7)}…${k.slice(-4)}` : '…');

/** A light check before saving: the real check is the API's answer. */
export function keyProblem(k: string): string | null {
  const t = k.trim();
  if (!t) return 'Paste the key first.';
  if (/\s/.test(t)) return 'A key has no spaces. Copy it again from the Claude Console.';
  if (t.length < 20) return 'This looks too short to be an API key.';
  return null;
}
