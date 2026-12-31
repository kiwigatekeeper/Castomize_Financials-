import { openDB, type IDBPDatabase } from 'idb';
import type { Bill, Dataset } from '../domain/datasets';
import { GENESIS_HASH, seal, type Journal, type JournalDraft } from '../domain/journal';
import { complete, type Backup, type CustomView, type LogEntry, type SavedState } from './state';

export * from './state';

/**
 * Local-first storage. Everything lives in this browser's IndexedDB, on this
 * computer only. The built page can reach nothing but itself. Use Data → Download backup to keep a copy, and to move computers.
 *
 * The figures published with the site (published.ts) are shown from memory: while
 * they are, nothing here is written, so figures saved in this browser stay as they were.
 */

let shown: Backup | null = null;

/** Shows published figures instead of the ones saved in this browser. */
export function showPublished(figures: Backup): void { shown = figures; }

/** Whether this browser holds figures of its own, from before they were published. */
export async function hasOwnFigures(): Promise<boolean> {
  const own = (await (await db()).get('kv', 'state')) as SavedState | undefined;
  return Boolean(own && (own.historical || own.pack || own.datasets?.length || own.bills?.length));
}

// The app was called Books until 0.12.1. This name, the 'books-backup' format and the 'books.…' keys stay as they
// are: changing them would hide the figures already saved in a browser and refuse older backups.
const DB_NAME = 'books';
let dbPromise: Promise<IDBPDatabase> | null = null;

function db(): Promise<IDBPDatabase> {
  dbPromise ??= openDB(DB_NAME, 1, {
    upgrade(d) {
      d.createObjectStore('kv');
      const j = d.createObjectStore('journals', { keyPath: 'id' });
      // Why: a unique index makes two journals with the same number impossible.
      j.createIndex('number', 'number', { unique: true });
      d.createObjectStore('log', { keyPath: 'id', autoIncrement: true });
    },
  });
  return dbPromise;
}

export async function loadState(): Promise<SavedState> {
  if (shown) return complete(structuredClone(shown.state));
  return complete((await (await db()).get('kv', 'state')) as SavedState | undefined);
}

export async function saveState(state: SavedState): Promise<void> {
  if (shown) return;
  // structuredClone strips anything that is not plain data before it is stored.
  await (await db()).put('kv', structuredClone(state), 'state');
}

/**
 * Saves only the self-built statements, on top of what is stored, so unsaved
 * assumption edits elsewhere are not saved along with them.
 */
export async function saveCustomViews(views: CustomView[]): Promise<void> {
  if (shown) return;
  const stored = await loadState();
  stored.customViews = views;
  await saveState(stored);
}

/** Saves only the imported files, for the same reason. */
export async function saveDatasets(datasets: Dataset[]): Promise<void> {
  if (shown) return;
  const stored = await loadState();
  stored.datasets = datasets;
  await saveState(stored);
}

/** Bills, and the imported files whose payments they explain. Same reason. */
export async function saveBills(bills: Bill[], datasets: Dataset[]): Promise<void> {
  if (shown) return;
  const stored = await loadState();
  stored.bills = bills;
  stored.datasets = datasets;
  await saveState(stored);
}

export async function addLog(entry: Omit<LogEntry, 'id' | 'at'>): Promise<void> {
  if (shown) return;
  await (await db()).add('log', { ...structuredClone(entry), at: new Date().toISOString() });
}

export async function loadLog(): Promise<LogEntry[]> {
  if (shown) return [...shown.log];
  const all = (await (await db()).getAll('log')) as LogEntry[];
  return all.reverse();
}

export async function loadJournals(): Promise<Journal[]> {
  const all = shown ? structuredClone(shown.journals) : (await (await db()).getAll('journals')) as Journal[];
  return all.sort((a, b) => a.number - b.number);
}

function newId(): string {
  return globalThis.crypto.randomUUID();
}

/**
 * Posts a validated draft. The number is the next one in sequence and the
 * fingerprint chains to the previous journal. If another tab posted at the same
 * moment, the unique number index refuses the write and we try again.
 */
export async function postJournal(draft: JournalDraft, reverses?: Journal): Promise<Journal> {
  if (shown) throw new Error('These figures are for reading only.');
  for (let attempt = 0; attempt < 3; attempt++) {
    const existing = await loadJournals();
    const last = existing.at(-1);
    const journal = await seal(draft, {
      id: newId(),
      number: (last?.number ?? 0) + 1,
      postedAt: new Date().toISOString(),
      prevHash: last?.hash ?? GENESIS_HASH,
    });
    try {
      const tx = (await db()).transaction('journals', 'readwrite');
      await tx.store.add(journal);
      if (reverses) await tx.store.put({ ...reverses, reversedById: journal.id });
      await tx.done;
      return journal;
    } catch (e) {
      if (attempt === 2) throw e;
    }
  }
  throw new Error('Could not post the journal.');
}

// ---------- Backup ----------

export async function exportBackup(): Promise<Backup> {
  return {
    format: 'books-backup',
    formatVersion: 1,
    exportedAt: new Date().toISOString(),
    state: await loadState(),
    journals: await loadJournals(),
    log: await loadLog(),
  };
}

/** The figures this browser had saved before published ones were shown. */
export async function exportOwnFigures(): Promise<Backup> {
  const d = await db();
  return {
    format: 'books-backup',
    formatVersion: 1,
    exportedAt: new Date().toISOString(),
    state: complete((await d.get('kv', 'state')) as SavedState | undefined),
    journals: (await d.getAll('journals')) as Journal[],
    log: ((await d.getAll('log')) as LogEntry[]).reverse(),
  };
}

/** Replaces everything in this browser with the backup's contents. */
export async function restoreBackup(backup: Backup): Promise<void> {
  if (shown) return;
  const d = await db();
  const tx = d.transaction(['kv', 'journals', 'log'], 'readwrite');
  await Promise.all([tx.objectStore('kv').clear(), tx.objectStore('journals').clear(), tx.objectStore('log').clear()]);
  await tx.objectStore('kv').put(backup.state, 'state');
  for (const j of backup.journals) await tx.objectStore('journals').add(j);
  for (const l of backup.log) await tx.objectStore('log').add(l);
  await tx.done;
}

export async function wipeEverything(): Promise<void> {
  if (shown) return;
  const d = await db();
  const tx = d.transaction(['kv', 'journals', 'log'], 'readwrite');
  await Promise.all([tx.objectStore('kv').clear(), tx.objectStore('journals').clear(), tx.objectStore('log').clear()]);
  await tx.done;
}
