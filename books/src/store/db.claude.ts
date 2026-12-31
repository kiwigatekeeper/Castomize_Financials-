import type { Bill, Dataset } from '../domain/datasets';
import { GENESIS_HASH, seal, type Journal, type JournalDraft } from '../domain/journal';
import { use } from '../claude/bridge';
import { setStatus } from '../claude/status';
import { ChangedElsewhere, StoreError, Vault } from '../claude/vault';
import { complete, emptyState, type Backup, type CustomView, type LogEntry, type SavedState } from './state';

export * from './state';

/**
 * Takes the place of db.ts in the copy that runs inside Claude. A page there
 * cannot count on the browser to keep anything, so the figures go to the page's
 * own store, in the part that only the signed-in person can read.
 *
 * Everything is kept in memory too: a change shows at once and is saved a
 * moment later. The label at the top says "Saved" only when it really is.
 */

/** The history can grow long, so it is saved in books of this many entries, and only the last one is rewritten. */
const LOG_BOOK = 20;
const FIXED = ['core', 'datasets', 'bills', 'journals'] as const;

let vault: Vault | undefined;
let opened: Promise<void> | null = null;
let state: SavedState = emptyState();
let journals: Journal[] = [];
/** One text or list per book; undefined until it has been read. */
let log: (LogEntry[] | undefined)[] = [];

/** What the store holds now, so that a save only sends what changed. */
const saved = new Map<string, string>();
const logBooksToSave = new Set<number>();
let extraBooks = 0;

const text = (value: unknown) => JSON.stringify(value);

function sections(): Record<typeof FIXED[number], string> {
  const { datasets, bills, ...core } = state;
  return { core: text(core), datasets: text(datasets), bills: text(bills), journals: text(journals) };
}

async function openStore(): Promise<void> {
  const [store, user] = await Promise.all([use('db'), use('user')]);
  const id = await user?.id();
  if (!store || !id) throw new Error('signed out');
  for (let attempt = 1; ; attempt++) {
    vault?.close();
    vault = new Vault(store, `data/users/${id}/financials`, () => setStatus({ kind: 'elsewhere', unsaved: pending() }));
    const names = await vault.open(() => {
      const line = document.querySelector('.boot p');
      if (line) line.textContent = 'Still waiting for your saved figures. Check the internet connection…';
    });
    try {
      await fill(names);
      return;
    } catch (e) {
      // Another window saved between the two reads: its version is the one to open.
      if (attempt === 3 || !(e instanceof StoreError) || e.code !== 'missing') throw e;
    }
  }
}

async function fill(names: string[]): Promise<void> {
  const found = await Promise.all(FIXED.map((name) => vault!.load(name)));
  saved.clear();
  FIXED.forEach((name, i) => { if (found[i] !== null) saved.set(name, found[i]!); });
  const [core, datasets, bills, posted] = found.map((t) => (t === null ? undefined : JSON.parse(t) as unknown));
  state = complete({ ...(core as SavedState | undefined ?? emptyState()), datasets: (datasets as Dataset[]) ?? [], bills: (bills as Bill[]) ?? [] });
  journals = (posted as Journal[]) ?? [];
  const books = names.filter((n) => n.startsWith('log')).length;
  log = Array.from({ length: books }, () => undefined);
  logBooksToSave.clear();
  extraBooks = 0;
  if (books) await openBook(books - 1);
}

async function openBook(i: number): Promise<LogEntry[]> {
  const found = log[i] ?? JSON.parse(await vault!.load(`log${i}`) ?? '[]') as LogEntry[];
  log[i] ??= found;
  return log[i]!;
}

const ready = (): Promise<void> => (opened ??= openStore().catch((e) => { opened = null; throw e; }));

// ---------- saving ----------

let timer: ReturnType<typeof setTimeout> | undefined;
let running: Promise<void> | null = null;
let touched = false;

/** True while a change is not in the store yet. */
export const pending = (): boolean => touched || running !== null;

function changed(): void {
  touched = true;
  setStatus({ kind: 'saving' });
  clearTimeout(timer);
  timer = setTimeout(() => void flush(), 350);
}

/** Saves now. `overwrite` puts this window's version over one saved elsewhere. */
export async function flush(opts: { overwrite?: boolean } = {}): Promise<void> {
  clearTimeout(timer);
  if (running) { await running; if (!touched && !opts.overwrite) return; }
  running = write(opts).finally(() => { running = null; });
  await running;
  if (touched) return; // failed, or changed again meanwhile: the label says which
  setStatus({ kind: 'saved' });
}

async function write(opts: { overwrite?: boolean }): Promise<void> {
  touched = false;
  const changes = new Map<string, string | null>();
  for (const [name, now] of Object.entries(sections())) if (opts.overwrite || saved.get(name) !== now) changes.set(name, now);
  const books = opts.overwrite ? log.map((_, i) => i) : [...logBooksToSave];
  // Books of history never opened in this window are kept as the store has them.
  const keep = log.flatMap((b, i) => (b ? [] : [`log${i}`]));
  const extra = extraBooks;
  try {
    for (const i of books) if (log[i]) changes.set(`log${i}`, text(log[i]));
    for (let i = log.length; i < log.length + extra; i++) changes.set(`log${i}`, null);
    if (!changes.size) return;
    logBooksToSave.clear();
    extraBooks = 0;
    await vault!.save(changes, { ...opts, keep });
    for (const name of FIXED) { const t = changes.get(name); if (typeof t === 'string') saved.set(name, t); }
  } catch (e) {
    touched = true;
    books.forEach((i) => logBooksToSave.add(i));
    extraBooks = Math.max(extraBooks, extra);
    setStatus(e instanceof ChangedElsewhere ? { kind: 'elsewhere', unsaved: true } : { kind: 'failed', why: whyNot(e) });
  }
}

function whyNot(e: unknown): string {
  const code = e instanceof StoreError ? e.code : '';
  if (code === 'quota_exceeded') return 'the storage for this page is full. Download a backup, then delete files you no longer need';
  if (code === 'revoked' || code === 'not_granted') return 'this page lost access to your Claude account. Download a backup, then open the page again';
  if (code === 'invalid_argument') return 'Claude did not accept the change. Download a backup before you close this window';
  return 'your Claude account could not be reached';
}

/** Forgets what is in memory and reads the store again. */
export async function reopen(): Promise<void> {
  clearTimeout(timer);
  await running;
  touched = false;
  opened = null;
  await ready();
  setStatus({ kind: 'saved' });
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => { if (document.hidden && touched) void flush(); });
  window.addEventListener('online', () => { if (touched && !running) void flush(); });
}

// ---------- the same functions as db.ts ----------

export async function loadState(): Promise<SavedState> {
  await ready();
  return structuredClone(state);
}

export async function saveState(next: SavedState): Promise<void> {
  await ready();
  state = structuredClone(next);
  changed();
}

export async function saveCustomViews(views: CustomView[]): Promise<void> {
  await saveState({ ...state, customViews: views });
}

export async function saveDatasets(datasets: Dataset[]): Promise<void> {
  await saveState({ ...state, datasets });
}

export async function saveBills(bills: Bill[], datasets: Dataset[]): Promise<void> {
  await saveState({ ...state, bills, datasets });
}

export async function addLog(entry: Omit<LogEntry, 'id' | 'at'>): Promise<void> {
  await ready();
  if (!log.length || log.at(-1)!.length >= LOG_BOOK) log.push([]);
  const last = log.length - 1;
  log[last]!.push({ ...structuredClone(entry), at: new Date().toISOString() });
  logBooksToSave.add(last);
  changed();
}

export async function loadLog(): Promise<LogEntry[]> {
  await ready();
  const books = await Promise.all(log.map((_, i) => openBook(i)));
  return books.flat().map((entry, i) => ({ ...entry, id: i + 1 })).reverse();
}

export async function loadJournals(): Promise<Journal[]> {
  await ready();
  return structuredClone(journals).sort((a, b) => a.number - b.number);
}

export async function postJournal(draft: JournalDraft, reverses?: Journal): Promise<Journal> {
  const last = (await loadJournals()).at(-1);
  const journal = await seal(draft, {
    id: globalThis.crypto.randomUUID(), number: (last?.number ?? 0) + 1, postedAt: new Date().toISOString(), prevHash: last?.hash ?? GENESIS_HASH,
  });
  journals = [...journals.map((j) => (reverses && j.id === reverses.id ? { ...j, reversedById: journal.id } : j)), journal];
  changed();
  return journal;
}

export async function exportBackup(): Promise<Backup> {
  // Newest entry first and numbered, as in a backup of the public site: each can restore the other's.
  return { format: 'books-backup', formatVersion: 1, exportedAt: new Date().toISOString(), state: await loadState(), journals: await loadJournals(), log: await loadLog() };
}

async function replaceAll(next: SavedState, posted: Journal[], entries: LogEntry[]): Promise<void> {
  await ready();
  const before = log.length;
  state = structuredClone(next);
  journals = structuredClone(posted);
  log = [];
  for (let i = 0; i < entries.length; i += LOG_BOOK) log.push(structuredClone(entries.slice(i, i + LOG_BOOK)));
  logBooksToSave.clear();
  log.forEach((_, i) => logBooksToSave.add(i));
  extraBooks = Math.max(0, before + extraBooks - log.length);
  changed();
  await flush();
}

export async function restoreBackup(backup: Backup): Promise<void> {
  const entries = [...backup.log ?? []].sort((a, b) => (a.id ?? 0) - (b.id ?? 0) || a.at.localeCompare(b.at));
  await replaceAll(complete(backup.state), backup.journals, entries.map(({ id: _, ...entry }) => entry));
}

export async function wipeEverything(): Promise<void> {
  await replaceAll(emptyState(), [], []);
}

// Inside Claude, no figures come with the page: they are always the person's own.
export function showPublished(_figures: Backup): void { /* never used */ }
export const hasOwnFigures = async (): Promise<boolean> => false;
export const exportOwnFigures = exportBackup;
