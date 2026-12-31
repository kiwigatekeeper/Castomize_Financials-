/** Takes the place of free-ai.ts: inside Claude, Claude reads the files, so OpenRouter is never used. */
export const freeAi = (): null => null;
export function forgetFreeAi(): void { /* nothing to forget */ }
export const comingBack = (): boolean => false;
export async function finishConnecting(): Promise<void> { /* never called */ }
export async function startConnecting(): Promise<string> { throw new Error('Not used here.'); }
export function onFreeAiChange(_: () => void): void { /* never changes */ }
