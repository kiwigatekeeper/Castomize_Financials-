import { openDB, type IDBPDatabase } from 'idb';
import { isFiguresFile, openLock, unseal, WrongLink, type Box, type Lock } from './lock';
import { isBackup, type Backup } from './state';

/**
 * The figures published with the site: figures.json, next to the page. It is
 * locked (see lock.ts). With the private link they open here, for reading only; they
 * are kept in memory and never mixed with figures saved in this browser.
 */

/** Something to tell the reader as it is. */
export class CannotLoad extends Error {}

export interface Published { lock: Lock; box: Box }

/** Null when nothing is published yet, or when the page is opened as a file. */
export async function findPublished(): Promise<Published | null> {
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
  if (!isFiguresFile(file)) throw new CannotLoad('The published figures are in a form this page does not know. Reload the page.');
  return file.lock && file.box ? { lock: file.lock, box: file.box } : null;
}

async function read(p: Published, key: CryptoKey): Promise<Backup> {
  const figures: unknown = JSON.parse(await unseal(p.lock, p.box, key));
  if (!isBackup(figures)) throw new Error('The published figures are damaged.');
  return figures;
}

// ---------- remembering the link on this device ----------

// So the plain address of the site opens too, once the private link was used.
interface Kept { pub: string; key: CryptoKey; link: string }
const door = (): Promise<IDBPDatabase> => openDB('financials-door', 1, { upgrade(d) { d.createObjectStore('keys'); } });
let openedWith: string | null = null;

/** The key of the link in use, to share it again. */
export const linkInUse = () => openedWith;

export async function openWithLink(p: Published, link: string): Promise<Backup> {
  const key = await openLock(p.lock, link);
  const figures = await read(p, key);
  openedWith = link;
  // A private window may refuse to keep it: the link is then needed again next time.
  try { await (await door()).put('keys', { pub: p.lock.pub, key, link } satisfies Kept, 'published'); } catch { /* not kept */ }
  return figures;
}

export async function openRemembered(p: Published): Promise<Backup | null> {
  try {
    const kept = await (await door()).get('keys', 'published') as Kept | undefined;
    // After a change of link the old key no longer fits.
    if (!kept || kept.pub !== p.lock.pub) return null;
    const figures = await read(p, kept.key);
    openedWith = kept.link;
    return figures;
  } catch {
    return null;
  }
}

export async function forgetDevice(): Promise<void> {
  try { await (await door()).clear('keys'); } catch { /* nothing was kept */ }
}

export { WrongLink };
