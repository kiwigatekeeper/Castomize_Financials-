import { describe, expect, it } from 'vitest';
import { isFiguresFile, lockFromCode, makeLock, makePassword, openLock, seal, setupCode, unseal, WrongPassword } from '../src/store/lock';

const SECRET = JSON.stringify({ company: 'Larkspur Robotics', cash: '410000.00', note: 'é漢🙂' });

describe('the lock on the published figures', () => {
  it('makes passwords nobody could guess, easy to copy by hand', () => {
    const many = Array.from({ length: 200 }, makePassword);
    expect(new Set(many).size).toBe(200);
    for (const p of many) expect(p).toMatch(/^([A-HJKMNP-Z2-9]{4}-){3}[A-HJKMNP-Z2-9]{4}$/);
    // Every letter turns up: none is left out by the draw.
    expect(new Set(many.join('').replace(/-/g, '')).size).toBe(31);
  });

  it('opens with the password, whatever the dashes and capitals', async () => {
    const password = makePassword();
    const lock = await makeLock(password);
    const box = await seal(lock, SECRET);
    for (const typed of [password, password.toLowerCase(), password.replace(/-/g, ' '), ` ${password.replace(/-/g, '')} `]) {
      expect(await unseal(lock, box, await openLock(lock, typed))).toBe(SECRET);
    }
  });

  it('stays shut with any other password', async () => {
    const lock = await makeLock('AAAA-BBBB-CCCC-DDDD');
    await expect(openLock(lock, 'AAAA-BBBB-CCCC-DDDE')).rejects.toBeInstanceOf(WrongPassword);
    await expect(openLock(lock, '')).rejects.toBeInstanceOf(WrongPassword);
  });

  it('locks with the setup code alone, which does not hold the password and cannot open anything', async () => {
    const password = makePassword();
    const lock = await makeLock(password);
    const code = setupCode(lock);
    expect(code).not.toContain(password.replace(/-/g, ''));
    const wrapped = `\n ${code.slice(0, 120)}\n${code.slice(120)}  `;
    const again = lockFromCode(wrapped);
    expect(again).toEqual(lock);
    const box = await seal(again, SECRET);
    expect(await unseal(lock, box, await openLock(lock, password))).toBe(SECRET);
    // A key pair of someone else's does not fit.
    const other = await makeLock('ZZZZ-ZZZZ-ZZZZ-ZZZZ');
    await expect(unseal(lock, box, await openLock(other, 'ZZZZ-ZZZZ-ZZZZ-ZZZZ'))).rejects.toThrow();
  });

  it('refuses a setup code that was cut or changed', async () => {
    const code = setupCode(await makeLock('AAAA-BBBB-CCCC-DDDD'));
    for (const bad of [code.slice(0, 200), code.slice(5), `${code}!`, '', 'sk-ant-not-a-code', code.replace('.', '')]) expect(() => lockFromCode(bad)).toThrow(/setup code/);
  });

  it('shows nothing of the figures in the published file, and never the same bytes twice', async () => {
    const lock = await makeLock('AAAA-BBBB-CCCC-DDDD');
    const [a, b] = [await seal(lock, SECRET), await seal(lock, SECRET)];
    expect(a.data).not.toBe(b.data);
    const file = JSON.stringify({ format: 'financials-figures', v: 1, lock, box: a });
    for (const word of ['Larkspur', '410000', 'cash', Buffer.from('Larkspur').toString('base64').slice(0, 9)]) expect(file).not.toContain(word);
    expect(isFiguresFile(JSON.parse(file))).toBe(true);
    // One changed character and it does not open: a damaged file never shows wrong figures.
    const broken = { ...a, data: a.data.slice(0, 40) + (a.data[40] === 'A' ? 'B' : 'A') + a.data.slice(41) };
    await expect(unseal(lock, broken, await openLock(lock, 'AAAA-BBBB-CCCC-DDDD'))).rejects.toThrow();
  });
});
