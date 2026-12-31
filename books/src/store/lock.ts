import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate';

/**
 * The lock on the figures published with the site (figures.json).
 *
 * The site is public, so the figures in it are encrypted. It works like a
 * letterbox: anyone holding the "setup code" can put figures in, and only the
 * password takes them out. The password is made in the browser of the person who
 * sets it up; the setup code does not contain it, so whoever publishes the
 * figures never needs to know it.
 *
 *   password --PBKDF2--> wraps a private key (P-256)    = the lock
 *   figures  --AES-256--> with a new key each time, that only the private key finds again
 *
 * Standard Web Crypto only. Used by the page and by tools/lock-figures.ts.
 */

export interface Lock { v: 1; salt: string; iv: string; pub: string; key: string }
export interface Box { v: 1; pub: string; iv: string; data: string }
export interface FiguresFile { format: 'financials-figures'; v: 1; lock: Lock | null; box: Box | null }

export class WrongPassword extends Error {}

/** Work a guess costs. The figure OWASP gives for PBKDF2 with SHA-256. */
const ROUNDS = 600_000;
/** No letter or digit that looks like another one (0 and O, 1, I and L). */
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const LENGTH = 16;
const CODE = 'FIN1.';
const CURVE = { name: 'ECDH', namedCurve: 'P-256' } as const;

type Bytes = Uint8Array<ArrayBuffer>;
const subtle = () => globalThis.crypto.subtle;
const random = (n: number): Bytes => globalThis.crypto.getRandomValues(new Uint8Array(n));

const b64 = (bytes: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const bytes = (text: string): Bytes => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** A password nobody could guess: 16 letters and digits, in groups of four (about 79 bits). */
export function makePassword(): string {
  const out: string[] = [];
  while (out.length < LENGTH) {
    // Values past the last whole multiple are thrown away, so every letter is equally likely.
    for (const n of random(32)) if (n < 256 - (256 % LETTERS.length) && out.length < LENGTH) out.push(LETTERS[n % LETTERS.length]!);
  }
  return out.join('').replace(/(.{4})(?=.)/g, '$1-');
}

/** Dashes, spaces and small letters make no difference. */
const plain = (password: string) => password.toUpperCase().replace(/[^A-Z0-9]/g, '');

async function passwordKey(password: string, salt: Bytes, use: 'encrypt' | 'decrypt'): Promise<CryptoKey> {
  const base = await subtle().importKey('raw', strToU8(plain(password)) as Bytes, 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ROUNDS }, base, { name: 'AES-GCM', length: 256 }, false, [use]);
}

export async function makeLock(password: string): Promise<Lock> {
  const pair = await subtle().generateKey(CURVE, true, ['deriveBits']) as CryptoKeyPair;
  const salt = random(16);
  const iv = random(12);
  const secret = await subtle().exportKey('pkcs8', pair.privateKey);
  const wrapped = await subtle().encrypt({ name: 'AES-GCM', iv }, await passwordKey(password, salt, 'encrypt'), secret);
  return { v: 1, salt: b64(salt), iv: b64(iv), pub: b64(new Uint8Array(await subtle().exportKey('raw', pair.publicKey))), key: b64(new Uint8Array(wrapped)) };
}

/** The private key, once the password is right. It can be used, not read out again. */
export async function openLock(lock: Lock, password: string): Promise<CryptoKey> {
  let secret: ArrayBuffer;
  try {
    secret = await subtle().decrypt({ name: 'AES-GCM', iv: bytes(lock.iv) }, await passwordKey(password, bytes(lock.salt), 'decrypt'), bytes(lock.key));
  } catch {
    throw new WrongPassword('This password does not open the figures.');
  }
  return subtle().importKey('pkcs8', secret, CURVE, false, ['deriveBits']);
}

/** The key of one box, from one side's private key and the other side's public one. */
async function boxKey(mine: CryptoKey, theirs: Bytes, from: string, to: string, use: 'encrypt' | 'decrypt'): Promise<CryptoKey> {
  const shared = await subtle().deriveBits({ name: 'ECDH', public: await subtle().importKey('raw', theirs, CURVE, false, []) }, mine, 256);
  const base = await subtle().importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: strToU8(`financials figures 1 ${from} ${to}`) as Bytes }, base, { name: 'AES-GCM', length: 256 }, false, [use]);
}

/** Locks a text. Needs the lock only, never the password. */
export async function seal(lock: Lock, text: string): Promise<Box> {
  const once = await subtle().generateKey(CURVE, false, ['deriveBits']) as CryptoKeyPair;
  const pub = b64(new Uint8Array(await subtle().exportKey('raw', once.publicKey)));
  const iv = random(12);
  const data = await subtle().encrypt({ name: 'AES-GCM', iv }, await boxKey(once.privateKey, bytes(lock.pub), pub, lock.pub, 'encrypt'), gzipSync(strToU8(text), { level: 9 }) as Bytes);
  return { v: 1, pub, iv: b64(iv), data: b64(new Uint8Array(data)) };
}

export async function unseal(lock: Lock, box: Box, key: CryptoKey): Promise<string> {
  const zipped = await subtle().decrypt({ name: 'AES-GCM', iv: bytes(box.iv) }, await boxKey(key, bytes(box.pub), box.pub, lock.pub, 'decrypt'), bytes(box.data));
  return strFromU8(gunzipSync(new Uint8Array(zipped)));
}

// ---------- the setup code: the lock, as one line of text ----------

export const setupCode = (lock: Lock): string => CODE + [lock.salt, lock.iv, lock.pub, lock.key]
  .map((t) => t.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')).join('.');

export function lockFromCode(code: string): Lock {
  const text = code.replace(/\s+/g, '');
  const parts = text.slice(CODE.length).split('.').map((t) => t.replace(/-/g, '+').replace(/_/g, '/'));
  const sizes = [16, 12, 65];
  const ok = text.startsWith(CODE) && parts.length === 4 && parts.every((p) => p !== '' && /^[A-Za-z0-9+/]+$/.test(p))
    && sizes.every((n, i) => bytes(parts[i]!).length === n) && bytes(parts[3]!).length > 100;
  if (!ok) throw new Error('This is not a whole setup code. Copy it again with the button.');
  const [salt, iv, pub, key] = parts.map((p) => b64(bytes(p))) as [string, string, string, string];
  return { v: 1, salt, iv, pub, key };
}

export function isFiguresFile(value: unknown): value is FiguresFile {
  const v = value as FiguresFile;
  return Boolean(v && v.format === 'financials-figures' && v.v === 1 && (v.lock === null || typeof v.lock?.key === 'string') && (v.box === null || typeof v.box?.data === 'string'));
}
