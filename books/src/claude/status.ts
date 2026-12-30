/** Whether the figures on screen are saved, for the label at the top and the message bar. */

export type SaveStatus =
  | { kind: 'saved' }
  | { kind: 'saving' }
  /** The last change is only in this window. */
  | { kind: 'failed'; why: string }
  /** Someone (the same person, elsewhere) saved after this window was opened. `unsaved`: this window has a change too. */
  | { kind: 'elsewhere'; unsaved: boolean };

let now: SaveStatus = { kind: 'saved' };
const listeners = new Set<(s: SaveStatus) => void>();

export const saveStatus = (): SaveStatus => now;
export function setStatus(s: SaveStatus): void {
  now = s;
  listeners.forEach((l) => l(s));
}
export function onStatus(l: (s: SaveStatus) => void): void {
  listeners.add(l);
  l(now);
}
