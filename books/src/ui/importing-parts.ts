import { documentScreen } from './screens/document';

/**
 * Bringing files in happens somewhere else: documents are given to Claude in a
 * chat, and the figures are published with the site. So the site itself has no
 * "Import a file". The copy that runs inside Claude (importing-parts.claude.ts),
 * which is also used to prepare the figures, still has it.
 */

export const canImport: boolean = false;
/** The address #/imports/… stays, for links to one document. */
export const importsScreen: (rerender: () => void, param: string) => HTMLElement = documentScreen;
export const importCard = (_rerender: () => void): HTMLElement | null => null;
export const readerCards = (_rerender: () => void): (HTMLElement | null)[] => [];
export function forgetReaders(): void { /* nothing is connected */ }

/** Leftovers of the versions that read files with an AI: a key this page no longer uses should not stay in the browser. */
export function tidyUp(): void {
  try {
    for (const k of ['books.openrouter', 'books.openrouter.pending', 'books.reader', 'books.claude']) localStorage.removeItem(k);
    // The private link of 0.18.0, kept by the browser.
    indexedDB.deleteDatabase('financials-door');
  } catch { /* storage is off, so there is nothing to remove */ }
}
