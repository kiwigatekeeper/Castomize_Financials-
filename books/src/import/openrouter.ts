import { OPENROUTER, freeAi } from '../store/free-ai';
import { ClaudeError } from './claude';

/**
 * Asking Gemma 4 through OpenRouter. Free models only: every id below ends in
 * ":free", so a request can never cost anything. "data_collection: deny" refuses
 * any service that may train on what it is given, and "only" keeps the request
 * with Google, the one service the person was told about.
 *
 * Checked against openrouter.ai/docs (December 2026). The free service is often
 * busy (429): the site waits and asks again, the smaller size standing in for
 * the larger one. Every try counts towards the day's free requests.
 */

export const FREE_MODELS = ['google/gemma-4-31b-it:free', 'google/gemma-4-26b-a4b-it:free'];
const MAX_ANSWER = 32_000;
/** Seconds to wait before each new try. */
const WAITS = [4, 12, 25, 45];

export interface Answer { text: string; truncated: boolean; inputTokens: number; outputTokens: number }

export function buildQuestion(prompt: string, pictures: string[]): Record<string, unknown> {
  return {
    model: FREE_MODELS[0], models: FREE_MODELS,
    provider: { only: ['google-ai-studio'], data_collection: 'deny' },
    messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, ...pictures.map((url) => ({ type: 'image_url', image_url: { url } }))] }],
    temperature: 0, max_tokens: MAX_ANSWER, stream: true,
  };
}

/** Something OpenRouter answered instead of a text. `wait`: worth asking again, after so many seconds when it says so. */
export class Refusal extends Error {
  constructor(message: string, readonly wait: number | null | undefined = undefined) { super(message); }
}

interface ErrorBody { code?: number | string; message?: string; metadata?: { headers?: Record<string, string>; error_type?: string; limit_source?: string } }

const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
/** The day's count starts again at midnight UTC. */
const tomorrow = (now: number) => { const d = new Date(now); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1); };

export function refusal(status: number, e: ErrorBody = {}, retryAfter: string | null = null, now = Date.now()): Refusal {
  const said = `${e.message ?? ''}`;
  if (status === 401) return new Refusal('OpenRouter no longer accepts this connection. Disconnect it under Data & settings, then connect it again.');
  if (status === 402) return new Refusal('OpenRouter says this account owes money, so it refuses even free requests. Check the account on openrouter.ai.');
  if (status === 429 && /per[-_ ]day|daily/i.test(`${said} ${e.metadata?.limit_source ?? ''}`)) return new Refusal(`Today’s free requests are used up. They start again at ${clock(tomorrow(now))}, your time.`);
  if (status === 404) return new Refusal('OpenRouter has no private free service for Gemma 4 right now, so nothing was read. Try again later.');
  if (status === 403) return new Refusal('OpenRouter refused to pass on this document.');
  if (status === 413) return new Refusal('This part of the document is too large to send. Split the file into smaller ones.');
  if (status === 400) return new Refusal(`Gemma 4 could not take this file${said ? ` (${said.slice(0, 160)})` : ''}.`);
  const seconds = Number(retryAfter);
  return new Refusal('The free service is busy.', retryAfter && Number.isFinite(seconds) ? Math.min(90, Math.max(1, seconds)) : null);
}

/** Reads the server-sent events of a streamed answer, a piece at a time. */
export class ChatStream {
  private buffer = '';
  text = '';
  finish: string | null = null;
  inputTokens = 0;
  outputTokens = 0;

  push(chunk: string): void {
    this.buffer += chunk.replace(/\r\n/g, '\n');
    let end: number;
    while ((end = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, end);
      this.buffer = this.buffer.slice(end + 1);
      // Lines starting with ":" only keep the connection open.
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]' || !data) continue;
      let e: { error?: ErrorBody; choices?: { delta?: { content?: string | null }; finish_reason?: string | null }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
      try { e = JSON.parse(data) as typeof e; } catch { continue; }
      if (e.error) throw refusal(Number(e.error.code) || 502, e.error);
      const c = e.choices?.[0];
      this.text += c?.delta?.content ?? '';
      if (c?.finish_reason) this.finish = c.finish_reason;
      if (e.usage) { this.inputTokens = e.usage.prompt_tokens ?? 0; this.outputTokens = e.usage.completion_tokens ?? 0; }
    }
  }
}

const dataUrl = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result));
  r.onerror = () => reject(new ClaudeError('A page could not be prepared for sending.'));
  r.readAsDataURL(blob);
});

/** Waits, but no longer than the person does. */
const pause = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  const stop = () => { clearTimeout(timer); reject(new ClaudeError('Stopped.', true)); };
  const timer = setTimeout(() => { signal.removeEventListener('abort', stop); resolve(); }, ms);
  if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
});

async function once(body: string, key: string, signal: AbortSignal, onText?: (soFar: string) => void): Promise<Answer> {
  const response = await fetch(`${OPENROUTER}/api/v1/chat/completions`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body, signal,
  });
  if (!response.ok) {
    const e = await response.json().catch(() => null) as { error?: ErrorBody } | null;
    throw refusal(response.status, e?.error ?? {}, response.headers.get('retry-after'));
  }
  const reader = response.body?.getReader();
  if (!reader) throw new ClaudeError('This browser cannot read the answer as it arrives.');
  const stream = new ChatStream();
  const decoder = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    stream.push(decoder.decode(value, { stream: true }));
    onText?.(stream.text);
  }
  stream.push(`${decoder.decode()}\n`);
  if (stream.finish === 'content_filter') throw new Refusal('Gemma 4 declined to read this document.');
  // Cut before the end, or nothing written: the same question is asked again.
  if (!stream.finish || !stream.text.trim()) throw new Refusal('The answer was cut before the end.', null);
  return { text: stream.text, truncated: stream.finish === 'length', inputTokens: stream.inputTokens, outputTokens: stream.outputTokens };
}

/** Answers already given, so a try that stopped halfway goes on from there instead of starting over. */
const kept = new Map<string, { at: number; answer: Answer }>();
const KEEP = 60 * 60_000;

export interface Question { prompt: string; images?: Blob[]; signal: AbortSignal; again?: boolean; onText?: (soFar: string) => void; onWait?: (text: string) => void }

export async function askGemma(q: Question): Promise<Answer> {
  const key = freeAi()?.key;
  if (!key) throw new ClaudeError('Connect OpenRouter first, under Data & settings.');
  const pictures = await Promise.all((q.images ?? []).map(dataUrl));
  const body = JSON.stringify(buildQuestion(q.prompt, pictures));
  for (const [k, v] of kept) if (Date.now() - v.at > KEEP) kept.delete(k);
  const before = q.again ? kept.get(body) : undefined;
  if (before) return before.answer;
  for (let round = 0; ; round++) {
    try {
      const answer = await once(body, key, q.signal, q.onText);
      kept.set(body, { at: Date.now(), answer });
      return answer;
    } catch (e) {
      if (q.signal.aborted) throw new ClaudeError('Stopped.', true);
      if (e instanceof ClaudeError) throw e;
      if (e instanceof Refusal && e.wait === undefined) throw new ClaudeError(e.message, /used up|private free/.test(e.message));
      if (round === WAITS.length) {
        throw new ClaudeError(e instanceof Refusal
          ? 'The free AI service is too busy right now. Nothing is lost: wait a few minutes, then press Try again.'
          : 'OpenRouter could not be reached. Check the internet connection, then press Try again.', true);
      }
      const seconds = Math.max(WAITS[round]!, e instanceof Refusal ? e.wait ?? 0 : 0);
      for (let left = seconds; left > 0; left--) {
        q.onWait?.(`The free service is busy. Trying again in ${left} second${left === 1 ? '' : 's'} (${round + 2} of ${WAITS.length + 1})`);
        await pause(1000, q.signal);
      }
    }
  }
}

export interface FreeLeft { left: number; limit: number }

/** How many free requests are left today, or null when OpenRouter does not say. */
export async function freeLeft(): Promise<FreeLeft | null> {
  const key = freeAi()?.key;
  if (!key) return null;
  try {
    const r = await fetch(`${OPENROUTER}/api/v1/key`, { headers: { authorization: `Bearer ${key}` } });
    const { data } = await r.json() as { data?: { free_model_daily_requests?: { limit?: number; remaining?: number } } };
    const d = data?.free_model_daily_requests;
    return typeof d?.remaining === 'number' && typeof d.limit === 'number' ? { left: d.remaining, limit: d.limit } : null;
  } catch {
    return null;
  }
}
