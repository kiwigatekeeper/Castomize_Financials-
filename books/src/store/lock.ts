import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate';

/**
 * The lock on the figures published with the site (figures.json).
 *
 * The site is public, so the figures in it are encrypted. A private link opens
 * them: the part after "#" is the key, and browsers never send that part to the
 * server. It works like a letterbox: the lock in figures.json lets new figures
 * be put in at each update, and only the link takes them out.
 *
 *   key of the link --PBKDF2--> wraps a private key (P-256)    = the lock
 *   figures         --AES-256--> with a new key each time, that only the private key finds again
 *
 * Standard Web Crypto only. Used by the page and by tools/lock-figures.ts.
 */

export interface Lock { v: 1; salt: string; iv: string; pub: string; key: string }
export interface Box { v: 1; pub: string; iv: string; data: string }
export interface FiguresFile { format: 'financials-figures'; v: 1; lock: Lock | null; box: Box | null }

export class WrongLink extends Error {}

/** Work a guess costs. The figure OWASP gives for PBKDF2 with SHA-256. */
const ROUNDS = 600_000;
/** No letter or digit that looks like another one (0 and O, 1, I and L). */
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const LENGTH = 24;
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

/** A key nobody could guess: 24 letters and digits (about 119 bits). */
export function makeLinkKey(): string {
  const out: string[] = [];
  while (out.length < LENGTH) {
    // Values past the last whole multiple are thrown away, so every letter is equally likely.
    for (const n of random(32)) if (n < 256 - (256 % LETTERS.length) && out.length < LENGTH) out.push(LETTERS[n % LETTERS.length]!);
  }
  return out.join('');
}

/** The page address that opens the figures. */
export const privateLink = (page: string, key: string) => `${page.split('#')[0]}#open=${key}`;

/** The key in a whole link, in the part after "#", or typed alone. Null when there is none. */
export function keyFrom(text: string): string | null {
  const t = text.trim();
  const found = /(?:^|[#?&])open=([^&#\s]+)/i.exec(t)?.[1] ?? (/^[A-Za-z0-9]+$/.test(t) ? t : '');
  const key = found.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return key.length === LENGTH ? key : null;
}

async function wrappingKey(linkKey: string, salt: Bytes, use: 'encrypt' | 'decrypt'): Promise<CryptoKey> {
  const base = await subtle().importKey('raw', strToU8(linkKey) as Bytes, 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ROUNDS }, base, { name: 'AES-GCM', length: 256 }, false, [use]);
}

export async function makeLock(linkKey: string): Promise<Lock> {
  const pair = await subtle().generateKey(CURVE, true, ['deriveBits']) as CryptoKeyPair;
  const salt = random(16);
  const iv = random(12);
  const secret = await subtle().exportKey('pkcs8', pair.privateKey);
  const wrapped = await subtle().encrypt({ name: 'AES-GCM', iv }, await wrappingKey(linkKey, salt, 'encrypt'), secret);
  return { v: 1, salt: b64(salt), iv: b64(iv), pub: b64(new Uint8Array(await subtle().exportKey('raw', pair.publicKey))), key: b64(new Uint8Array(wrapped)) };
}

/** The private key, once the link is right. It can be used, not read out again. */
export async function openLock(lock: Lock, linkKey: string): Promise<CryptoKey> {
  let secret: ArrayBuffer;
  try {
    secret = await subtle().decrypt({ name: 'AES-GCM', iv: bytes(lock.iv) }, await wrappingKey(linkKey, bytes(lock.salt), 'decrypt'), bytes(lock.key));
  } catch {
    throw new WrongLink('This link does not open the figures.');
  }
  return subtle().importKey('pkcs8', secret, CURVE, false, ['deriveBits']);
}

/** The key of one box, from one side's private key and the other side's public one. */
async function boxKey(mine: CryptoKey, theirs: Bytes, from: string, to: string, use: 'encrypt' | 'decrypt'): Promise<CryptoKey> {
  const shared = await subtle().deriveBits({ name: 'ECDH', public: await subtle().importKey('raw', theirs, CURVE, false, []) }, mine, 256);
  const base = await subtle().importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: strToU8(`financials figures 1 ${from} ${to}`) as Bytes }, base, { name: 'AES-GCM', length: 256 }, false, [use]);
}

/** Locks a text. Needs the lock only, never the link. */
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

export function isFiguresFile(value: unknown): value is FiguresFile {
  const v = value as FiguresFile;
  return Boolean(v && v.format === 'financials-figures' && v.v === 1 && (v.lock === null || typeof v.lock?.key === 'string') && (v.box === null || typeof v.box?.data === 'string'));
}
