import { use } from '../claude/bridge';

/** Takes the place of claude-settings.ts: reading runs on the person's Claude plan, so there is no key to keep. */

export interface ClaudeSettings { key: string; model: string }

let reachable = true;
if (typeof window !== 'undefined') void use('sample').then((s) => { reachable = s !== null; });

/** `key` is only a yes or no here: whether Claude can be asked from this view. */
export const claudeSettings = (): ClaudeSettings => ({ key: reachable ? 'plan' : '', model: 'Claude' });
export function saveClaudeSettings(_: ClaudeSettings): void { /* nothing to keep */ }
export function forgetClaudeKey(): void { /* nothing to forget */ }
export const maskKey = (k: string) => k;
export const keyProblem = (_: string): string | null => null;
