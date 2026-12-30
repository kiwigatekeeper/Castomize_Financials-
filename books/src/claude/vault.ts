import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate';
import type { DocRef, Snapshot, Store } from './bridge';

/**
 * Keeps a set of named texts ("sections") in the store of a Claude page.
 *
 * A document there holds at most 256 KB, and there are no transactions. So each
 * section is compressed and cut into parts, every save writes its parts under
 * new names, and one last write (the "contents" document) switches to them. A
 * save cut in the middle therefore leaves the previous version whole.
 *
 * Two windows cannot silently overwrite each other: the contents carry a stamp,
 * and a save is refused when the stamp is no longer the one this window opened.
 *
 * An answer that did not come from the store itself is never taken for "nothing
 * saved yet": that would show an empty app, and the next save would wipe the rest.
 */

/** Characters per part: base64 text, with room to spare under 256 KB. */
const PART = 230_000;

interface Contents { v: 1; rev: number; stamp: string; savedAt: string; sections: Record<string, { parts: string[]; size: number }> }
const EMPTY: Contents = { v: 1, rev: 0, stamp: '', savedAt: '', sections: {} };

export class ChangedElsewhere extends Error {}
export class StoreError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

const token = () => Array.from(globalThis.crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(36).padStart(2, '0')).join('');

export function pack(text: string): string[] {
  const zipped = gzipSync(strToU8(text), { level: 6 });
  let binary = '';
  for (let i = 0; i < zipped.length; i += 0x8000) binary += String.fromCharCode(...zipped.subarray(i, i + 0x8000));
  const all = btoa(binary);
  const parts: string[] = [];
  for (let i = 0; i < all.length; i += PART) parts.push(all.slice(i, i + PART));
  return parts;
}

export function unpack(parts: string[]): string {
  const binary = atob(parts.join(''));
  return strFromU8(gunzipSync(Uint8Array.from(binary, (c) => c.charCodeAt(0))));
}

/** One retry after a short wait, for the errors that pass by themselves. */
async function patiently<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    const code = (e as { code?: string }).code ?? '';
    if (code !== 'unavailable' && code !== 'resource_exhausted') throw asStoreError(e);
    await new Promise((r) => setTimeout(r, 1200 + Math.random() * 1500));
    try { return await run(); } catch (again) { throw asStoreError(again); }
  }
}

function asStoreError(e: unknown): Error {
  if (e instanceof Error) return e;
  const { code = 'unavailable', message = '' } = e as { code?: string; message?: string };
  return new StoreError(code, message);
}

/** Runs the jobs a few at a time, in order of starting. */
async function each<T, R>(items: T[], run: (item: T, i: number) => Promise<R>, atOnce = 4): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(atOnce, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await run(items[i]!, i); }
  }));
  return out;
}

export class Vault {
  private readonly contents: DocRef;
  private base: Contents = EMPTY;
  private readonly mine = new Set<string>();
  private stop: (() => void) | null = null;

  constructor(private readonly store: Store, private readonly path: string, private readonly onElsewhere: () => void) {
    this.contents = store.doc(path);
  }

  close(): void { this.stop?.(); this.stop = null; }

  private part(id: string): DocRef { return this.store.doc(`${this.path}/parts/${id}`); }

  /** Waits for the store's own answer, then keeps listening for saves made in other windows. */
  open(slow: () => void): Promise<string[]> {
    this.stop?.();
    return new Promise((resolve, reject) => {
      let answered = false;
      const timer = setTimeout(slow, 10_000);
      this.stop = this.contents.onSnapshot((snap) => {
        if (snap.metadata.fromCache || snap.metadata.hasPendingWrites) return;
        const found = read(snap);
        if (!answered) {
          answered = true;
          clearTimeout(timer);
          this.base = found;
          resolve(Object.keys(found.sections));
        } else if (found.stamp !== this.base.stamp && !this.mine.has(found.stamp)) {
          this.onElsewhere();
        }
      }, (e) => {
        clearTimeout(timer);
        if (!answered) reject(new StoreError(e.code, e.message));
      });
    });
  }

  async load(section: string): Promise<string | null> {
    const entry = this.base.sections[section];
    if (!entry) return null;
    const parts = await each(entry.parts, (id) => patiently(async () => {
      const snap = await this.part(id).get();
      const text = snap.data()?.t;
      // A part never changes once written, so a copy kept by the browser is as good as the store's.
      if (!snap.exists || typeof text !== 'string') throw { code: snap.metadata.fromCache ? 'unavailable' : 'missing', message: `part ${id}` };
      return text;
    }));
    const text = unpack(parts);
    if (text.length !== entry.size) throw new StoreError('damaged', `section ${section}`);
    return text;
  }

  /**
   * Saves the given sections and leaves the others as they are. A null text removes its section.
   * `overwrite` replaces whatever another window saved, except the sections named in `keep`.
   */
  async save(changes: Map<string, string | null>, opts: { overwrite?: boolean; keep?: string[] } = {}): Promise<void> {
    const before = await patiently(() => this.contents.get());
    const stored = read(before);
    if (opts.overwrite) {
      this.base = stored;
    } else if (before.metadata.fromCache ? stored.rev > this.base.rev : stored.stamp !== this.base.stamp) {
      if (!this.mine.has(stored.stamp)) throw new ChangedElsewhere('changed elsewhere');
      this.base = stored; // our own save, whose confirmation got lost
    }

    const next: Contents = { v: 1, rev: this.base.rev + 1, stamp: token(), savedAt: new Date().toISOString(), sections: { ...this.base.sections } };
    if (opts.overwrite) for (const name of Object.keys(next.sections)) if (!opts.keep?.includes(name)) delete next.sections[name];
    const writes: { id: string; t: string }[] = [];
    for (const [name, text] of changes) {
      delete next.sections[name];
      if (text === null) continue;
      const parts = pack(text).map((t, i) => ({ id: `${name}-${next.stamp}-${i}`, t }));
      writes.push(...parts);
      next.sections[name] = { parts: parts.map((p) => p.id), size: text.length };
    }
    await each(writes, (w) => patiently(() => this.part(w.id).set({ t: w.t })), 3);
    this.mine.add(next.stamp);
    await patiently(() => this.contents.set(next as unknown as Record<string, unknown>));

    const kept = new Set(Object.values(next.sections).flatMap((s) => s.parts));
    const old = Object.values(this.base.sections).flatMap((s) => s.parts).filter((id) => !kept.has(id));
    this.base = next;
    // Tidying up can fail without harm: these parts are no longer listed anywhere.
    void each(old, (id) => this.part(id).delete().catch(() => undefined), 2);
  }
}

function read(snap: Snapshot): Contents {
  if (!snap.exists) return EMPTY;
  const d = snap.data() as unknown as Contents;
  if (d?.v !== 1 || typeof d.sections !== 'object') throw new StoreError('damaged', 'contents');
  return d;
}
