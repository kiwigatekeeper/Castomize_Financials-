import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askGemma, buildQuestion, ChatStream, FREE_MODELS, freeLeft, refusal } from '../src/import/openrouter';
import { challengeOf, comingBack, finishConnecting, forgetFreeAi, freeAi, startConnecting } from '../src/store/free-ai';
import { chooseReader, reader } from '../src/store/reader';

class Store {
  map = new Map<string, string>();
  getItem = (k: string) => this.map.get(k) ?? null;
  setItem = (k: string, v: string) => { this.map.set(k, v); };
  removeItem = (k: string) => { this.map.delete(k); };
}

const chunk = (o: unknown) => `data: ${JSON.stringify(o)}\n\n`;
const says = (text: string, finish = 'stop') => [': OPENROUTER PROCESSING\n\n', chunk({ choices: [{ delta: { content: text }, finish_reason: null }] }), chunk({ choices: [{ delta: { content: '' }, finish_reason: finish }], usage: { prompt_tokens: 10, completion_tokens: 5 } }), 'data: [DONE]\n\n'].join('');
const ok = (body: string) => new Response(body, { status: 200 });
const no = (status: number, error: object = {}, headers = {}) => new Response(JSON.stringify({ error }), { status, headers });

beforeEach(() => {
  vi.stubGlobal('localStorage', new Store());
  vi.stubGlobal('location', { protocol: 'https:', origin: 'https://example.github.io', pathname: '/Financials-/', search: '' });
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('connecting OpenRouter', () => {
  it('asks with a secret of its own and keeps only what comes back for it', async () => {
    const url = new URL(await startConnecting());
    expect(url.origin + url.pathname).toBe('https://openrouter.ai/auth');
    expect(url.searchParams.get('callback_url')).toBe('https://example.github.io/Financials-/');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    const pending = JSON.parse(localStorage.getItem('books.openrouter.pending')!) as { verifier: string; state: string };
    expect(url.searchParams.get('code_challenge')).toBe(await challengeOf(pending.verifier));
    expect(url.search).not.toContain(pending.verifier);

    const calls: [string, RequestInit][] = [];
    vi.stubGlobal('fetch', async (u: string, i: RequestInit) => { calls.push([u, i]); return ok(JSON.stringify({ key: 'test-only' })); });
    await expect(finishConnecting('?code=abc&state=other')).rejects.toThrow('not started from this browser');
    expect(calls).toHaveLength(0);
    const back = `?code=abc&state=${pending.state}`;
    expect([comingBack(back), comingBack('?utm=1'), comingBack('')]).toEqual([true, false, false]);
    await finishConnecting(back);
    expect(calls[0]![0]).toBe('https://openrouter.ai/api/v1/auth/keys');
    expect(JSON.parse(String(calls[0]![1].body))).toEqual({ code: 'abc', code_verifier: pending.verifier, code_challenge_method: 'S256' });
    expect(freeAi()!.key).toBe('test-only');
    expect(reader()).toMatchObject({ who: 'free', name: 'Gemma 4' });
    await expect(finishConnecting(back)).rejects.toThrow(); // a code works once
    forgetFreeAi();
    expect([freeAi(), reader()]).toEqual([null, null]);
  });

  it('knows the test example of the standard', async () => {
    expect(await challengeOf('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it('keeps the choice between two AIs', () => {
    localStorage.setItem('books.openrouter', '{"key":"test-only"}');
    localStorage.setItem('books.claude', '{"key":"test-only-claude","model":"claude-sonnet-5-6"}');
    expect(reader()!.who).toBe('free');
    chooseReader('claude');
    expect(reader()!.who).toBe('claude');
  });
});

describe('asking Gemma 4', () => {
  beforeEach(() => localStorage.setItem('books.openrouter', '{"key":"test-only"}'));

  it('can only ever use free models, at a service that does not train on what it gets', () => {
    expect(FREE_MODELS.every((m) => m.startsWith('google/gemma-4') && m.endsWith(':free'))).toBe(true);
    const q = buildQuestion('Read', ['data:image/jpeg;base64,AA']);
    expect(q).toMatchObject({ models: FREE_MODELS, provider: { only: ['google-ai-studio'], data_collection: 'deny' } });
    expect(FREE_MODELS).toContain(q.model);
  });

  it('puts the pieces of an answer together, wherever they are cut', () => {
    for (const size of [1, 7, 1000]) {
      const s = new ChatStream();
      const body = says('{"kind":"table"} S$ ’ok’');
      for (let i = 0; i < body.length; i += size) s.push(body.slice(i, i + size));
      expect([s.text, s.finish, s.outputTokens]).toEqual(['{"kind":"table"} S$ ’ok’', 'stop', 5]);
    }
  });

  it('waits and asks again when the free service is busy', async () => {
    vi.useFakeTimers();
    const answers = [no(429, { code: 429, message: 'Provider returned error' }), ok(chunk({ error: { code: 502, message: 'down' }, choices: [{ delta: { content: '' }, finish_reason: 'error' }] })), ok(says('done'))];
    const fetches = vi.fn(async (_: string, __: RequestInit) => answers.shift()!);
    vi.stubGlobal('fetch', fetches);
    const waits: string[] = [];
    const run = askGemma({ prompt: 'busy', signal: new AbortController().signal, onWait: (t) => waits.push(t) });
    await vi.advanceTimersByTimeAsync(60_000);
    expect((await run).text).toBe('done');
    expect(fetches).toHaveBeenCalledTimes(3);
    expect(waits[0]).toContain('Trying again in 4 seconds (2 of 5)');
    expect(new Headers(fetches.mock.calls[0]![1].headers).get('authorization')).toBe('Bearer test-only');
    // The same question after a try that stopped later on is not asked again.
    expect((await askGemma({ prompt: 'busy', signal: new AbortController().signal, again: true })).text).toBe('done');
    expect(fetches).toHaveBeenCalledTimes(3);
  });

  it('gives up after five tries, and says nothing is lost', async () => {
    vi.useFakeTimers();
    const fetches = vi.fn(async () => no(429));
    vi.stubGlobal('fetch', fetches);
    const run = askGemma({ prompt: 'never', signal: new AbortController().signal }).catch((e: Error & { passing: boolean }) => e);
    await vi.advanceTimersByTimeAsync(200_000);
    expect(await run).toMatchObject({ passing: true, message: expect.stringContaining('Nothing is lost') });
    expect(fetches).toHaveBeenCalledTimes(5);
  });

  it('does not insist when asking again is useless', async () => {
    const fetches = vi.fn(async () => no(429, { message: 'Rate limit exceeded: free-models-per-day. ' }));
    vi.stubGlobal('fetch', fetches);
    await expect(askGemma({ prompt: 'day', signal: new AbortController().signal })).rejects.toThrow('used up');
    vi.stubGlobal('fetch', async () => no(401));
    await expect(askGemma({ prompt: 'key', signal: new AbortController().signal })).rejects.toThrow('no longer accepts');
    vi.stubGlobal('fetch', async () => no(404, { message: 'No endpoints found matching your data policy (Free model training)' }));
    await expect(askGemma({ prompt: 'policy', signal: new AbortController().signal })).rejects.toThrow('no private free service');
    expect(fetches).toHaveBeenCalledTimes(1);
    expect(refusal(503, {}, '20').wait).toBe(20);
  });

  it('stops when the person does', async () => {
    const abort = new AbortController();
    vi.stubGlobal('fetch', async () => no(429));
    const run = askGemma({ prompt: 'stop', signal: abort.signal, onWait: () => abort.abort() });
    await expect(run).rejects.toThrow('Stopped');
  });

  it('says how many free requests are left', async () => {
    vi.stubGlobal('fetch', async () => ok('{"data":{"free_model_daily_requests":{"used":12,"limit":50,"remaining":38}}}'));
    expect(await freeLeft()).toEqual({ left: 38, limit: 50 });
    vi.stubGlobal('fetch', async () => ok('{"data":{}}'));
    expect(await freeLeft()).toBeNull();
  });
});
