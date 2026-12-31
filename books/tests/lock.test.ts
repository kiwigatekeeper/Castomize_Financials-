import { describe, expect, it } from 'vitest';
import { isFiguresFile, keyFrom, makeLinkKey, makeLock, openLock, privateLink, seal, unseal, WrongLink } from '../src/store/lock';

const SECRET = JSON.stringify({ company: 'Larkspur Robotics', cash: '410000.00', note: 'é漢🙂' });
const KEY = 'ABCDEFGHJKMNPQRSTUVWXYZ2';

describe('the lock on the published figures', () => {
  it('makes keys nobody could guess', () => {
    const many = Array.from({ length: 200 }, makeLinkKey);
    expect(new Set(many).size).toBe(200);
    for (const k of many) expect(k).toMatch(/^[A-HJKMNP-Z2-9]{24}$/);
    // Every letter turns up: none is left out by the draw.
    expect(new Set(many.join('')).size).toBe(31);
  });

  it('finds the key in a link, however it was pasted', () => {
    const link = privateLink('https://example.test/site/#/statements', KEY);
    expect(link).toBe(`https://example.test/site/#open=${KEY}`);
    for (const t of [link, ` ${link}\n`, `#open=${KEY}`, KEY, KEY.toLowerCase(), `${link}&x=1`, `Here it is: ${link}`]) expect(keyFrom(t)).toBe(KEY);
    for (const t of ['', 'https://example.test/site/', link.slice(0, -1), 'hello', `${KEY}A`]) expect(keyFrom(t)).toBeNull();
  });

  it('opens with the link, stays shut with any other', async () => {
    const key = makeLinkKey();
    const lock = await makeLock(key);
    const box = await seal(lock, SECRET);
    expect(await unseal(lock, box, await openLock(lock, key))).toBe(SECRET);
    await expect(openLock(lock, KEY)).rejects.toBeInstanceOf(WrongLink);
    await expect(openLock(lock, '')).rejects.toBeInstanceOf(WrongLink);
  });

  it('a new link shuts out the old one', async () => {
    const [before, after] = [await makeLock(KEY), await makeLock(makeLinkKey())];
    const box = await seal(after, SECRET);
    await expect(openLock(after, KEY)).rejects.toBeInstanceOf(WrongLink);
    await expect(unseal(after, box, await openLock(before, KEY))).rejects.toThrow();
  });

  it('shows nothing of the figures or the link in the published file, and never the same bytes twice', async () => {
    const lock = await makeLock(KEY);
    const [a, b] = [await seal(lock, SECRET), await seal(lock, SECRET)];
    expect(a.data).not.toBe(b.data);
    const file = JSON.stringify({ format: 'financials-figures', v: 1, lock, box: a });
    for (const word of [KEY, 'Larkspur', '410000', 'cash', Buffer.from('Larkspur').toString('base64').slice(0, 9)]) expect(file).not.toContain(word);
    expect(isFiguresFile(JSON.parse(file))).toBe(true);
    // One changed character and it does not open: a damaged file never shows wrong figures.
    const broken = { ...a, data: a.data.slice(0, 40) + (a.data[40] === 'A' ? 'B' : 'A') + a.data.slice(41) };
    await expect(unseal(lock, broken, await openLock(lock, KEY))).rejects.toThrow();
  });
});
