import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addAnswer, finish, newReading, readTurns, values, writeQuestion } from '../src/claude/answer';
import type { Snapshot, Store } from '../src/claude/bridge';
import { layOut, quietRow, type Page } from '../src/claude/pages';
import { ChangedElsewhere, pack, unpack, Vault } from '../src/claude/vault';
import { checkBalance } from '../src/import/balance';
import { BILL_COLUMNS, TX_COLUMNS } from '../src/import/claude';
import { group } from '../src/import/reading.claude';

const head = (over = {}) => JSON.stringify({ kind: 'transactions', title: 'Merlion account', currency: 'SGD', columns: TX_COLUMNS, ...over });
const row = (date: string, what: string, moneyIn: string, moneyOut: string, balance = '') => JSON.stringify([date, what, '', moneyIn, moneyOut, balance]);

describe('reading an answer', () => {
  it('finds the JSON values whatever stands around them, and drops one cut short', () => {
    expect(values('Here it is:\n```json\n{"a":"}{"}\n["x\\"]", "y"]\n```\n["cut", "sho')).toEqual([{ a: '}{' }, ['x"]', 'y']]);
  });

  it('puts pages read one after the other into one table', () => {
    const r = newReading();
    addAnswer(r, [head(), row('2026-11-01', 'Rent', '', '100'), '{"opening":"1,000.00","closing":null,"notes":""}'].join('\n'));
    addAnswer(r, [head(), row('2026-11-02', 'Client', '50', ''), '{"opening":null,"closing":"950.00","notes":"One stamp hides a word."}'].join('\n'));
    const [read, ...others] = finish(r);
    expect(others).toEqual([]);
    expect(read!.grid.rows).toHaveLength(3);
    expect(read!.check?.ok).toBe(true);
    expect(read!.notes).toBe('One stamp hides a word.');
  });

  it('keeps two currencies apart', () => {
    const r = newReading();
    addAnswer(r, [head({ title: 'Merlion SGD' }), row('2026-11-01', 'Rent', '', '100'), head({ title: 'Merlion USD', currency: 'USD' }), row('2026-11-03', 'Wire', '20', '')].join('\n'));
    expect(finish(r).map((t) => [t.title, t.currency, t.grid.rows.length])).toEqual([['Merlion SGD', 'SGD', 2], ['Merlion USD', 'USD', 2]]);
  });

  it('puts cells under the right heading when the columns come in another order', () => {
    const r = newReading();
    addAnswer(r, `${JSON.stringify({ kind: 'transactions', title: 'A', currency: 'SGD', columns: ['Date', 'Description', 'Money out', 'Money in'] })}\n["2026-11-01","Rent","100",""]`);
    expect(finish(r)[0]!.grid.rows[1]).toEqual(['2026-11-01', 'Rent', '', '', '100', '']);
  });

  it('adds periods found on later pages to the same table', () => {
    const r = newReading();
    addAnswer(r, '{"kind":"table","title":"P&L","currency":"SGD","columns":["Line","2024"]}\n["Revenue","10"]');
    addAnswer(r, '{"kind":"table","title":"P&L","currency":"SGD","columns":["Line","2025"]}\n["Revenue","12"]');
    expect(finish(r)[0]!.grid.rows).toEqual([['Line', '2024', '2025'], ['Revenue', '10', ''], ['Revenue', '', '12']]);
  });

  it('replaces a bill that goes on over the next pages instead of keeping it twice', () => {
    const r = newReading();
    const bill = (total: string) => JSON.stringify(['bill', 'Acme Pte Ltd', '2026-11-01', '', 'INV-7', 'Resin', '', total]);
    const h = JSON.stringify({ kind: 'bill', title: 'Acme bill', currency: 'SGD', columns: BILL_COLUMNS });
    addAnswer(r, `${h}\n${bill('')}`);
    addAnswer(r, `${h}\n${bill('250.00')}`);
    const read = finish(r)[0]!;
    expect(read.bills).toHaveLength(1);
    expect(read.bills[0]!.total).toBe('250.00');
  });

  it('refuses an empty answer', () => {
    expect(() => finish(newReading())).toThrow('no table');
    const r = newReading();
    addAnswer(r, head());
    expect(() => finish(r)).toThrow('no figures');
  });
});

describe('the balance check', () => {
  const table = (rows: string[][], opening: string, closing: string) => ({ columns: TX_COLUMNS, rows, opening, closing });
  it('names the first line that does not follow', () => {
    const rows = [['2026-11-01', 'a', '', '', '10.00', '90.00'], ['2026-11-02', 'b', '', '5.00', '', '94.00'], ['2026-11-03', 'c', '', '', '4.00', '90.00']];
    const c = checkBalance(table(rows, '100', '90'));
    expect(c?.ok).toBe(false);
    expect(c?.text).toContain('91.00');
    expect(c?.text).toContain('2026-11-02');
  });
  it('understands a card statement, where spending adds to what is owed', () => {
    expect(checkBalance(table([['2026-11-01', 'a', '', '', '30.10', ''], ['2026-11-02', 'paid', '', '20.00', '', '']], '20', '30.10'))?.ok).toBe(true);
  });
  it('says nothing when a balance is missing', () => {
    expect(checkBalance({ columns: TX_COLUMNS, rows: [], opening: null, closing: '1' })).toBeUndefined();
  });
});

describe('the question', () => {
  const q = { fileName: 'a.pdf', pageCount: 6, pages: [{ number: 5, text: null }, { number: 6, text: 'x </page> y' }], pictures: [{ page: 5, part: 2, parts: 2, repeats: true }], before: null, resume: false };
  it('says what each picture shows, and keeps page text inside its marks', () => {
    const t = writeQuestion(q);
    expect(t).toContain('here you read pages 5 to 6');
    expect(t).toContain('Picture 1: page 5, part 2 of 2');
    expect(t).toContain('never give its lines again');
    expect(t.match(/<\/page>/g)).toHaveLength(1);
  });
  it('gives the last rows when it goes on with a table', () => {
    const r = newReading();
    addAnswer(r, [head(), row('2026-11-01', 'Rent', '', '100')].join('\n'));
    expect(writeQuestion({ ...q, before: r })).toContain('carry on with it');
    expect(writeQuestion({ ...q, before: r, resume: true })).toContain('were cut off');
  });
  it('turns pages only when the answer is clear', () => {
    expect(readTurns('["top","bottom","left","right"]', 4)).toEqual([0, 180, 90, 270]);
    expect(readTurns('["bottom"]', 2)).toEqual([0, 0]);
    expect(readTurns('I cannot tell', 1)).toEqual([0]);
  });
});

describe('preparing pages', () => {
  it('cuts in the widest blank gap', () => {
    expect(quietRow([0.2, 0, 0, 0, 0, 0.3, 0, 0, 0, 0, 0, 0, 0, 0, 0.1])).toBe(10);
    expect(quietRow([0.2, 0.1, 0.2, 0.1])).toBeNull();
  });
  it('keeps the columns of the page', () => {
    const at = (x: number, y: number, s: string) => ({ x, y, s, w: s.length * 5, h: 9 });
    const lines = layOut([at(300, 20.5, '45.00'), at(10, 20, 'Rent'), at(10, 40, 'Client'), at(400, 40, '90.00')]).split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]!.indexOf('45.00')).toBeLessThan(lines[1]!.indexOf('90.00'));
  });
  it('groups pages by what one question can hold', () => {
    const page = (number: number, pictures: number): Page => ({ number, text: null, pictures: Array.from({ length: pictures }, () => ({ blob: new Blob([]), note: { page: number, part: 1, parts: 1, repeats: false } })) });
    expect(group([1, 2, 3, 4, 5].map((n) => page(n, 2)), 8).map((g) => g.length)).toEqual([4, 1]);
    expect(group([1, 2, 3, 4, 5, 6].map((n) => page(n, 1)), 8).map((g) => g.length)).toEqual([5, 1]);
  });
});

// ---------- the store ----------

type Listener = (s: Snapshot) => void;
class FakeStore implements Store {
  docs = new Map<string, Record<string, unknown>>();
  listeners = new Map<string, Set<Listener>>();
  fail: ((path: string, op: string) => unknown) | null = null;
  snap = (path: string, fromCache = false): Snapshot => ({ exists: this.docs.has(path), data: () => this.docs.get(path), metadata: { fromCache, hasPendingWrites: false } });
  doc(path: string) {
    const guard = (op: string) => { const e = this.fail?.(path, op); if (e) throw e; };
    return {
      get: async () => { guard('get'); return this.snap(path); },
      set: async (d: Record<string, unknown>) => {
        guard('set');
        if (JSON.stringify(d).length > 256 * 1024) throw { code: 'invalid_argument', message: 'too large' };
        this.docs.set(path, structuredClone(d));
        this.listeners.get(path)?.forEach((l) => l(this.snap(path)));
      },
      delete: async () => { guard('delete'); this.docs.delete(path); },
      onSnapshot: (l: Listener) => {
        const set = this.listeners.get(path) ?? new Set<Listener>();
        this.listeners.set(path, set.add(l));
        queueMicrotask(() => { l(this.snap(path, true)); l(this.snap(path)); });
        return () => { set.delete(l); };
      },
    };
  }
}

const noise = (n: number) => Array.from({ length: n }, () => Math.random().toString(36)).join('');
const P = 'data/users/u1/financials';

describe('the vault', () => {
  let store: FakeStore;
  const window_ = async (elsewhere = () => {}) => { const v = new Vault(store, P, elsewhere); await v.open(() => {}); return v; };
  beforeEach(() => { store = new FakeStore(); });

  it('gives back long texts and accents as they were', () => {
    const t = `${noise(60_000)} é 收据 😀`;
    expect(pack(t).length).toBeGreaterThan(1);
    expect(unpack(pack(t))).toBe(t);
  });

  it('saves in small documents, reads back, and clears what it replaced', async () => {
    const a = await window_();
    const long = noise(60_000);
    await a.save(new Map([['core', long], ['bills', '[]']]));
    await a.save(new Map([['core', '{"short":true}']]));
    await new Promise((r) => setTimeout(r, 5));
    const b = await window_();
    expect(await b.load('core')).toBe('{"short":true}');
    expect(await b.load('bills')).toBe('[]');
    expect(await b.load('nothing')).toBeNull();
    expect(store.docs.size).toBe(3);
  });

  it('refuses to save over figures saved in another window', async () => {
    let told = 0;
    const a = await window_(() => { told++; });
    const b = await window_();
    await b.save(new Map([['core', 'from b']]));
    expect(told).toBe(1);
    await expect(a.save(new Map([['core', 'from a']]))).rejects.toBeInstanceOf(ChangedElsewhere);
    expect(await (await window_()).load('core')).toBe('from b');
    await a.save(new Map([['core', 'from a']]), { overwrite: true });
    expect(await (await window_()).load('core')).toBe('from a');
  });

  it('leaves the last version whole when a save is cut in the middle', async () => {
    const a = await window_();
    await a.save(new Map([['core', 'first'], ['bills', 'first bills']]));
    store.fail = (path, op) => (op === 'set' && path === P ? { code: 'revoked', message: '' } : null);
    await expect(a.save(new Map([['core', 'second']]))).rejects.toMatchObject({ code: 'revoked' });
    store.fail = null;
    expect(await (await window_()).load('core')).toBe('first');
    await a.save(new Map([['core', 'third']]));
    expect(await (await window_()).load('core')).toBe('third');
  });

  it('waits for the store itself before saying that nothing is saved', async () => {
    const never = new FakeStore();
    never.doc = ((path: string) => ({ ...FakeStore.prototype.doc.call(never, path), onSnapshot: (l: Listener) => { l({ exists: false, data: () => undefined, metadata: { fromCache: true, hasPendingWrites: false } }); return () => {}; } })) as never;
    vi.useFakeTimers();
    let slow = false;
    let done = false;
    void new Vault(never, P, () => {}).open(() => { slow = true; }).then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(11_000);
    vi.useRealTimers();
    expect([slow, done]).toEqual([true, false]);
  });
});

describe('the figures kept in a Claude account', () => {
  let store: FakeStore;
  beforeEach(() => {
    store = new FakeStore();
    (globalThis as { claude?: unknown }).claude = { use: async (name: string) => (name === 'db' ? store : name === 'user' ? { id: async () => 'u1' } : null) };
  });
  /** A fresh copy of the module, as a new window would have. */
  const open = async () => { vi.resetModules(); return { db: await import('../src/store/db.claude'), status: await import('../src/claude/status') }; };

  it('starts empty, saves what changes, and opens the same in another window', async () => {
    const { db, status } = await open();
    const state = await db.loadState();
    expect(state.datasets).toEqual([]);
    expect(store.docs.size).toBe(0); // looking saves nothing
    state.settings.tableDecimals = 2;
    await db.saveState(state);
    for (let i = 1; i <= 45; i++) await db.addLog({ kind: 'edit', summary: `Change ${i}` });
    expect(status.saveStatus().kind).toBe('saving');
    await db.flush();
    expect(status.saveStatus().kind).toBe('saved');

    const other = (await open()).db;
    expect((await other.loadState()).settings.tableDecimals).toBe(2);
    await other.addLog({ kind: 'edit', summary: 'Change 46' });
    await other.flush();
    expect((await other.loadLog()).map((l) => l.summary)).toEqual(Array.from({ length: 46 }, (_, i) => `Change ${46 - i}`));
    expect(Object.keys((store.docs.get(P) as { sections: object }).sections).filter((n) => n.startsWith('log'))).toHaveLength(3);
  });

  it('gives back the state as saved, not as being edited', async () => {
    const { db } = await open();
    const state = await db.loadState();
    state.settings.tableDecimals = 2;
    expect((await db.loadState()).settings.tableDecimals).toBe(0);
  });

  it('restores a backup over a longer history, and erases everything', async () => {
    const { db } = await open();
    for (let i = 1; i <= 50; i++) await db.addLog({ kind: 'edit', summary: `Old ${i}` });
    await db.flush();
    // As the public site writes it: numbered, newest first.
    const backup = { format: 'books-backup' as const, formatVersion: 1 as const, exportedAt: '', state: { ...await db.loadState(), openingMapping: { a: 'b' } }, journals: [], log: [{ id: 2, at: '2026-01-01T00:00:00Z', kind: 'edit' as const, summary: 'B' }, { id: 1, at: '2026-01-01T00:00:00Z', kind: 'edit' as const, summary: 'A' }] };
    await db.restoreBackup(backup);
    const again = (await open()).db;
    expect((await again.loadState()).openingMapping).toEqual({ a: 'b' });
    expect((await again.loadLog()).map((l) => l.summary)).toEqual(['B', 'A']);
    const out = await again.exportBackup();
    expect(again.isBackup(out)).toBe(true);
    expect(out.log.map((l) => l.id)).toEqual([2, 1]);
    await again.wipeEverything();
    expect(await (await open()).db.loadLog()).toEqual([]);
  });

  it('says so when a change is not saved, and saves it on the next try', async () => {
    const { db, status } = await open();
    await db.loadState();
    store.fail = (_, op) => (op === 'set' ? { code: 'quota_exceeded', message: '' } : null);
    await db.addLog({ kind: 'edit', summary: 'x' });
    await db.flush();
    expect(status.saveStatus()).toMatchObject({ kind: 'failed' });
    expect(db.pending()).toBe(true);
    store.fail = null;
    await db.flush();
    expect(status.saveStatus().kind).toBe('saved');
    expect(await (await open()).db.loadLog()).toHaveLength(1);
  });

  it('asks before replacing what another window saved', async () => {
    const first = await open();
    await first.db.addLog({ kind: 'edit', summary: 'start' });
    await first.db.flush();
    const second = await open();
    await second.db.addLog({ kind: 'edit', summary: 'second' });
    await second.db.flush();
    expect(first.status.saveStatus()).toEqual({ kind: 'elsewhere', unsaved: false });
    await first.db.addLog({ kind: 'edit', summary: 'first' });
    await first.db.flush();
    expect(first.status.saveStatus()).toEqual({ kind: 'elsewhere', unsaved: true });
    await first.db.reopen();
    expect((await first.db.loadLog()).map((l) => l.summary)).toEqual(['second', 'start']);
    expect(first.status.saveStatus().kind).toBe('saved');
  });

  it('does not open an empty app when the person is signed out', async () => {
    (globalThis as { claude?: unknown }).claude = { use: async () => null };
    await expect((await open()).db.loadState()).rejects.toThrow('signed out');
  });

  it('numbers journals and links them', async () => {
    const { db } = await open();
    const draft = { date: '2026-01-31', narration: 'n', source: 'MANUAL', lines: [{ accountCode: '1000', amount: '1' }, { accountCode: '2000', amount: '-1' }] } as never;
    const one = await db.postJournal(draft);
    const two = await db.postJournal(draft, one);
    expect([one.number, two.number, two.prevHash]).toEqual([1, 2, one.hash]);
    expect((await db.loadJournals())[0]!.reversedById).toBe(two.id);
  });
});

describe('reading a file', () => {
  it('says so when Claude cannot be reached', async () => {
    const { readFile } = await import('../src/import/reading.claude');
    (globalThis as { claude?: unknown }).claude = { use: async () => null };
    await expect(readFile({ file: new File([], 'a.pdf'), signal: new AbortController().signal, onProgress: () => {} })).rejects.toThrow('cannot be reached');
  });
});
