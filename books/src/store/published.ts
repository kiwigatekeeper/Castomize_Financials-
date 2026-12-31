import { isBackup, type Backup } from './state';

/**
 * The figures published with the site: figures.json, next to the page. Anyone
 * who opens the site can read them. They are kept in memory, for reading only,
 * and never mixed with figures saved in this browser.
 */

/** Something to tell the reader as it is. */
export class CannotLoad extends Error {}

/** Null when nothing is published yet, or when the page is opened as a file. */
export async function findPublished(): Promise<Backup | null> {
  if (!/^https?:$/.test(location.protocol)) return null;
  let file: unknown;
  try {
    const r = await fetch('figures.json', { cache: 'no-cache' });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(String(r.status));
    file = await r.json();
  } catch {
    throw new CannotLoad('The figures could not be loaded. Check the internet connection, then reload the page.');
  }
  return isBackup(file) ? file : null;
}
