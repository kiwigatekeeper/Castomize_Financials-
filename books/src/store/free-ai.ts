/**
 * The connection to OpenRouter, the service that passes documents to Gemma 4,
 * a free AI model made by Google. Nobody copies a key: the person signs in on
 * openrouter.ai, and OpenRouter hands this page a key of its own (OAuth PKCE).
 * It is kept in this browser's local storage, apart from the figures, so it is
 * never in a backup, and it is only ever sent to openrouter.ai.
 */

const KEY = 'books.openrouter';
const PENDING = 'books.openrouter.pending';

export const OPENROUTER = 'https://openrouter.ai';
/** An authorization code works for ten minutes; signing up first can take a while. */
const PENDING_FOR = 60 * 60_000;

export interface FreeAi { key: string; since: string }

export function freeAi(): FreeAi | null {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<FreeAi> | null;
    return typeof saved?.key === 'string' && saved.key ? { key: saved.key, since: saved.since ?? '' } : null;
  } catch {
    return null;
  }
}

export function forgetFreeAi(): void {
  try { localStorage.removeItem(KEY); localStorage.removeItem(PENDING); } catch { /* nothing was stored */ }
}

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = (n: number) => base64url(crypto.getRandomValues(new Uint8Array(n)));

/** What OpenRouter compares at the end with the secret kept here, so a stolen code is worth nothing. */
export async function challengeOf(verifier: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
}

/** The address of this page, without its section or anything after "?". */
export const pageAddress = (l: { origin: string; pathname: string } = location) => `${l.origin}${l.pathname}`;

/** Notes a secret in this browser and gives the OpenRouter page to open. */
export async function startConnecting(): Promise<string> {
  if (!/^https?:$/.test(location.protocol) || !globalThis.crypto?.subtle) throw new Error('Open Financials at its web address to connect OpenRouter.');
  const verifier = random(48);
  const state = random(16);
  try { localStorage.setItem(PENDING, JSON.stringify({ verifier, state, at: Date.now() })); } catch {
    throw new Error('This browser does not allow saving the connection here (a private window, perhaps).');
  }
  const ask = new URLSearchParams({
    callback_url: pageAddress(), code_challenge: await challengeOf(verifier), code_challenge_method: 'S256', key_label: 'Financials', state,
  });
  return `${OPENROUTER}/auth?${ask}`;
}

/** True when this page was opened by OpenRouter coming back. */
export const comingBack = (search = location.search) => { const q = new URLSearchParams(search); return q.has('state') && (q.has('code') || q.has('error')); };

/** Swaps the code OpenRouter came back with for a key, and keeps it. Throws in plain words. */
export async function finishConnecting(search = location.search): Promise<void> {
  const q = new URLSearchParams(search);
  let pending = null as { verifier?: string; state?: string; at?: number } | null;
  try { pending = JSON.parse(localStorage.getItem(PENDING) ?? 'null') as { verifier?: string; state?: string; at?: number } | null; } catch { /* treated as missing */ }
  // Only an answer to a question asked from this browser counts.
  if (!pending?.verifier || pending.state !== q.get('state') || Date.now() - (pending.at ?? 0) > PENDING_FOR) throw new Error('This connection was not started from this browser, or it took too long. Press Connect OpenRouter again.');
  localStorage.removeItem(PENDING);
  const code = q.get('code');
  if (!code) throw new Error('The connection was not approved on OpenRouter. Nothing was changed.');
  let response: Response;
  try {
    response = await fetch(`${OPENROUTER}/api/v1/auth/keys`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, code_verifier: pending.verifier, code_challenge_method: 'S256' }),
    });
  } catch { throw new Error('OpenRouter could not be reached. Check the internet connection and press Connect OpenRouter again.'); }
  const answer = await response.json().catch(() => null) as { key?: unknown } | null;
  if (!response.ok || typeof answer?.key !== 'string' || !answer.key) throw new Error('OpenRouter did not accept the connection. Press Connect OpenRouter again.');
  try { localStorage.setItem(KEY, JSON.stringify({ key: answer.key, since: new Date().toISOString() })); } catch {
    throw new Error('This browser does not allow saving the connection here (a private window, perhaps).');
  }
}

/** Calls back when the connection was made or dropped in another tab. */
export function onFreeAiChange(run: () => void): void {
  window.addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) run(); });
}
