import { modelLabel } from '../import/claude';
import { claudeSettings } from './claude-settings';
import { freeAi } from './free-ai';

/**
 * Which AI reads what the site cannot read by itself: Gemma 4 through OpenRouter
 * (free), or Claude. Where both are set up, the person's choice is kept here.
 */

export interface Reader {
  who: 'free' | 'claude';
  /** Short, for buttons: "Read it with Gemma 4". */
  name: string;
  label: string;
  model: string;
}

export const GEMMA = 'gemma-4-free';
const CHOICE = 'books.reader';

export const readers = (): Reader[] => {
  const out: Reader[] = [];
  if (freeAi()) out.push({ who: 'free', name: 'Gemma 4', label: 'Gemma 4 (free)', model: GEMMA });
  const s = claudeSettings();
  if (s.key) out.push({ who: 'claude', name: 'Claude', label: modelLabel(s.model), model: s.model });
  return out;
};

/** Null when no AI is connected. */
export function reader(): Reader | null {
  const all = readers();
  let choice: string | null = null;
  try { choice = localStorage.getItem(CHOICE); } catch { /* no choice kept */ }
  return all.find((r) => r.who === choice) ?? all[0] ?? null;
}

export function chooseReader(who: Reader['who']): void {
  try { localStorage.setItem(CHOICE, who); } catch { /* the first one stays */ }
}

/** The name to show for a model noted on a figure or in History. */
export const readerLabel = (model: string) => (model === GEMMA ? 'Gemma 4 (free)' : modelLabel(model));
export const readerName = (model: string) => (model === GEMMA ? 'Gemma 4' : 'Claude');
