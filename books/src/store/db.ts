import { openDB, type IDBPDatabase } from 'idb';
import type { Account } from '../domain/accounts';
import { STARTER_CHART } from '../domain/accounts';
import type { Bill, Dataset, HistoricalSet, ManagementPack, SavedLayout } from '../domain/datasets';
import { GENESIS_HASH, seal, type Journal, type JournalDraft } from '../domain/journal';
import type { NegativeStyle } from '../reporting/format';

/**
 * Local-first storage. Everything lives in this browser's IndexedDB, on this
 * computer only. The built page can reach the Claude API and nothing else, and
 * only for a file the person chooses to send. Use Data → Download backup to keep a copy, and to move computers.
 */

export interface Settings {
  negativeStyle: NegativeStyle;
  tableDecimals: 0 | 2;
  lockDate: string | null;
}

/** A statement someone built themselves: chosen figures shown side by side. */
export interface CustomView {
  id: string;
  name: string;
  metricIds: string[];
  /** Amounts that add up over time shown as an average per month, so periods of different lengths compare. */
  perMonth: boolean;
  showMonths: boolean;
  showProjection: boolean;
}

export interface SavedState {
  formatVersion: 1;
  settings: Settings;
  historical: HistoricalSet | null;
  pack: ManagementPack | null; // the working copy you edit
  packImported: ManagementPack | null; // exactly as imported, for "reset" and comparison
  chart: Account[];
  openingMapping: Record<string, string>; // balance-sheet line id -> account code
  customViews: CustomView[];
  /** Files brought in through "Import a file". */
  datasets: Dataset[];
  /** Suppliers' bills and receipts. */
  bills: Bill[];
  /** Layouts confirmed once and recognised next time. */
  layouts: SavedLayout[];
}

export interface LogEntry {
  id?: number;
  at: string;
  kind: 'import' | 'edit' | 'post' | 'reverse' | 'restore' | 'reset' | 'settings';
  summary: string;
  /** For assumption edits: the pack as saved, so any version can be restored. */
  packSnapshot?: ManagementPack;
  /** For edits to the financial statements: the statements as they were just before the change, for Undo. */
  historicalSnapshot?: HistoricalSet;
}

export const emptyState = (): SavedState => ({
  formatVersion: 1,
  settings: { negativeStyle: 'parens', tableDecimals: 0, lockDate: null },
  historical: null,
  pack: null,
  packImported: null,
  chart: STARTER_CHART,
  openingMapping: {},
  customViews: [],
  datasets: [],
  bills: [],
  layouts: [],
});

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
  const saved = (await (await db()).get('kv', 'state')) as SavedState | undefined;
  return saved ? { ...emptyState(), ...saved, settings: { ...emptyState().settings, ...saved.settings } } : emptyState();
}

export async function saveState(state: SavedState): Promise<void> {
  // structuredClone strips anything that is not plain data before it is stored.
  await (await db()).put('kv', structuredClone(state), 'state');
}

/**
 * Saves only the self-built statements, on top of what is stored, so unsaved
 * assumption edits elsewhere are not saved along with them.
 */
export async function saveCustomViews(views: CustomView[]): Promise<void> {
  const stored = await loadState();
  stored.customViews = views;
  await saveState(stored);
}

/** Saves only the imported files, for the same reason. */
export async function saveDatasets(datasets: Dataset[]): Promise<void> {
  const stored = await loadState();
  stored.datasets = datasets;
  await saveState(stored);
}

/** Bills, and the imported files whose payments they explain. Same reason. */
export async function saveBills(bills: Bill[], datasets: Dataset[]): Promise<void> {
  const stored = await loadState();
  stored.bills = bills;
  stored.datasets = datasets;
  await saveState(stored);
}

export async function addLog(entry: Omit<LogEntry, 'id' | 'at'>): Promise<void> {
  await (await db()).add('log', { ...structuredClone(entry), at: new Date().toISOString() });
}

export async function loadLog(): Promise<LogEntry[]> {
  const all = (await (await db()).getAll('log')) as LogEntry[];
  return all.reverse();
}

export async function loadJournals(): Promise<Journal[]> {
  const all = (await (await db()).getAll('journals')) as Journal[];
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

export interface Backup {
  format: 'books-backup';
  formatVersion: 1;
  exportedAt: string;
  state: SavedState;
  journals: Journal[];
  log: LogEntry[];
}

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

export function isBackup(value: unknown): value is Backup {
  const v = value as Backup;
  return Boolean(v && v.format === 'books-backup' && v.formatVersion === 1 && v.state && Array.isArray(v.journals));
}

/** Replaces everything in this browser with the backup's contents. */
export async function restoreBackup(backup: Backup): Promise<void> {
  const d = await db();
  const tx = d.transaction(['kv', 'journals', 'log'], 'readwrite');
  await Promise.all([tx.objectStore('kv').clear(), tx.objectStore('journals').clear(), tx.objectStore('log').clear()]);
  await tx.objectStore('kv').put(backup.state, 'state');
  for (const j of backup.journals) await tx.objectStore('journals').add(j);
  for (const l of backup.log) await tx.objectStore('log').add(l);
  await tx.done;
}

export async function wipeEverything(): Promise<void> {
  const d = await db();
  const tx = d.transaction(['kv', 'journals', 'log'], 'readwrite');
  await Promise.all([tx.objectStore('kv').clear(), tx.objectStore('journals').clear(), tx.objectStore('log').clear()]);
  await tx.done;
}
