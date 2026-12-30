import { addAnswer, finish, newReading, readTurns, TURN_QUESTION, values, writeQuestion, type Question, type Reading, type Turn } from '../claude/answer';
import { use, type Sample, type SampleError } from '../claude/bridge';
import { openSource, type Page, type Source } from '../claude/pages';
import {
  buildMatchRequest, ClaudeError, MATCH_SYSTEM, readMatches, type ClaudeResult, type LineForClaude, type MatchResult, type PaymentForClaude,
} from './claude';
import type { ReadCall } from './reading';

/**
 * Takes the place of reading.ts in the copy that runs inside Claude: files are
 * read on the person's own Claude plan, with no API key.
 *
 * A document is read a few pages at a time, one question after the other. Each
 * question is asked once; a question that fails stops the reading, and trying
 * again does not ask twice what was already answered (answers are kept a while).
 */

export type { ReadCall };

const PAGES_AT_ONCE = 5;
const PICTURES_AT_ONCE = 8;
const TEXT_AT_ONCE = 60_000;
/** How long an answer can be used again after a try that was cut short. */
const KEEP = 20 * 60_000;
const PAYMENTS_AT_ONCE = 200;

const CUT = 'This part of the document is too long to read. Split the file into smaller ones (for example one month per file) and drop them one at a time.';

function problem(e: unknown): ClaudeError {
  if (e instanceof ClaudeError) return e;
  const { code = '', reason } = e as Partial<SampleError>;
  switch (code) {
    case 'cancelled': return new ClaudeError('Stopped.', true);
    case 'not_granted': return new ClaudeError('Claude needs your permission to read files for this page. Reload the page, try again, and choose Allow when Claude asks.');
    case 'rate_limited': return reason === 'usage_limit'
      ? new ClaudeError('You have reached the usage limit of your Claude plan. Try again when it resets.', true)
      : new ClaudeError('Too many requests to Claude at once. Wait a minute, then try again.', true);
    case 'session_expired': return new ClaudeError('You were signed out of Claude. Sign in again, then try again.', true);
    case 'sampling_disabled': case 'not_declared': case 'capability_disabled': case 'capability_removed':
      return new ClaudeError('Claude cannot be asked from this page with your account.');
    case 'images_unavailable': return new ClaudeError('This view cannot show pictures to Claude. Open the page on claude.ai in a browser.');
    case 'image_rejected': return new ClaudeError('Claude could not open the pictures of this document. Save it again as a PDF or JPEG and drop that file.');
    case 'refused': return new ClaudeError('Claude declined to read this document.');
    case 'prompt_too_large': return new ClaudeError(CUT);
    case 'empty_completion': return new ClaudeError('Claude gave no answer. Try again.');
    default: return new ClaudeError('The connection to Claude was cut before the end. Try again.', true);
  }
}

async function asker(): Promise<Sample> {
  const sample = await use('sample');
  if (!sample) throw new ClaudeError('Claude cannot be reached from this view. Open the page on claude.ai while signed in.');
  return sample;
}

/** `again`: use what Claude already answered to the same question, if it did. */
const memory = (again?: boolean) => (again ? { gcTime: KEEP } : { gcTime: KEEP, refresh: true });

/** Groups pages so that each question stays short enough to be answered in one go. */
export function group(pages: Page[], maxPictures: number): Page[][] {
  const groups: Page[][] = [];
  let pictures = 0;
  let text = 0;
  for (const p of pages) {
    const last = groups.at(-1);
    const length = p.text?.length ?? 0;
    if (last && last.length < PAGES_AT_ONCE && pictures + p.pictures.length <= maxPictures && text + length <= TEXT_AT_ONCE) {
      last.push(p);
      pictures += p.pictures.length;
      text += length;
    } else {
      groups.push([p]);
      pictures = p.pictures.length;
      text = length;
    }
  }
  return groups;
}

async function turnsOf(source: Source, sample: Sample, call: ReadCall, maxPictures: number): Promise<Map<number, Turn>> {
  const turns = new Map<number, Turn>();
  for (let i = 0; i < source.scans.length; i += maxPictures) {
    const some = source.scans.slice(i, i + maxPictures);
    call.onProgress(0, 'Checking which way up the pages are');
    const images: Blob[] = [];
    for (const n of some) images.push(await source.look(n));
    const { text } = await sample(TURN_QUESTION(some.length), { images, signal: call.signal, modelTier: 'default', cache: memory(call.again) });
    readTurns(text, some.length).forEach((t, k) => turns.set(some[k]!, t));
  }
  return turns;
}

export async function readFile(call: ReadCall): Promise<ClaudeResult[]> {
  const sample = await asker();
  let source: Source | null = null;
  try {
    const limits = await sample.limits().catch(() => null);
    if (!limits?.images) throw new ClaudeError('This view cannot show pictures to Claude. Open the page on claude.ai in a browser.');
    const maxPictures = Math.max(1, Math.min(limits.images.maxCount, PICTURES_AT_ONCE));
    call.onProgress(0, 'Opening the file');
    source = await openSource(call.file, call.signal);
    const turns = await turnsOf(source, sample, call, maxPictures);

    const pages: Page[] = [];
    for (let n = 1; n <= source.pageCount; n++) {
      if (call.signal.aborted) throw new ClaudeError('Stopped.', true);
      if (source.pageCount > 1) call.onProgress(0, `Preparing page ${n} of ${source.pageCount}`);
      const page = await source.read(n, turns.get(n) ?? 0);
      // Where only a few pictures fit in one question, the strips of a page go one after the other.
      for (let i = 0; i < page.pictures.length; i += maxPictures) pages.push({ ...page, text: i ? null : page.text, pictures: page.pictures.slice(i, i + maxPictures) });
    }

    const reading = newReading();
    for (const some of group(pages, maxPictures)) await readPages(some, reading, source.pageCount, sample, call);
    return finish(reading).map((read) => ({ read, inputTokens: 0, outputTokens: 0 }));
  } catch (e) {
    throw call.signal.aborted ? new ClaudeError('Stopped.', true) : problem(e);
  } finally {
    source?.close();
  }
}

const rowsIn = (r: Reading) => r.tables.reduce((n, t) => n + t.rows.length, 0);

async function readPages(pages: Page[], reading: Reading, pageCount: number, sample: Sample, call: ReadCall): Promise<void> {
  const first = pages[0]!.number;
  const last = pages.at(-1)!.number;
  const where = pageCount === 1 ? 'Reading it' : first === last ? `Reading page ${first} of ${pageCount}` : `Reading pages ${first} to ${last} of ${pageCount}`;
  const before = rowsIn(reading);
  const question: Question = {
    fileName: call.file.name, company: call.company, pageCount,
    pages: pages.map((p) => ({ number: p.number, text: p.text })),
    pictures: pages.flatMap((p) => p.pictures.map((x) => x.note)),
    before: reading.tables.length ? reading : null, resume: false,
  };
  const images = pages.flatMap((p) => p.pictures.map((x) => x.blob));
  const say = (extra: number, written: number) => call.onProgress(written, `${where}${before + extra ? `: ${before + extra} line${before + extra === 1 ? '' : 's'} so far` : ''}`);
  say(0, 0);
  let brought = 0;
  // An answer has a largest length. One cut short is carried on, as long as each round brings new rows.
  for (let round = 0; ; round++) {
    const { text, truncated } = await sample(writeQuestion(question), {
      images, signal: call.signal, cache: memory(call.again),
      onText: ({ text: soFar }) => say(brought + (soFar.match(/^\s*\["/gm)?.length ?? 0), soFar.length),
    });
    const added = addAnswer(reading, text);
    brought += added;
    if (!truncated) {
      if (!values(text).length) throw new ClaudeError('Claude’s answer could not be read as a table. Try again.');
      return;
    }
    if (!added || round === 5) throw new ClaudeError(CUT);
    question.before = reading;
    question.resume = true;
  }
}

// ---------- matching payments to the Monthly tracker ----------

export async function matchLines(call: { lines: LineForClaude[]; payments: PaymentForClaude[]; signal: AbortSignal }): Promise<MatchResult & { inputTokens: number; outputTokens: number }> {
  const sample = await asker();
  const result: MatchResult = { lines: [], points: [] };
  try {
    for (let i = 0; i < call.payments.length; i += PAYMENTS_AT_ONCE) {
      const some = call.payments.slice(i, i + PAYMENTS_AT_ONCE);
      const request = buildMatchRequest('', call.lines, some) as { messages: { content: { text: string }[] }[] };
      const { text, truncated } = await sample([
        MATCH_SYSTEM, request.messages[0]!.content[0]!.text,
        'Answer only with JSON of this shape, without a code fence: {"matches":[{"payment":1,"line":"L1"},{"payment":2,"line":"none"},{"payment":3,"line":"unsure"}],"points":["…"]}',
      ].join('\n\n'), { signal: call.signal, cache: false });
      const answer = values(text).find((v) => typeof v === 'object' && v !== null && 'matches' in v);
      const one = readMatches({ text: JSON.stringify(answer ?? null) === 'null' ? '' : JSON.stringify(answer), stopReason: truncated ? 'max_tokens' : 'end_turn', inputTokens: 0, outputTokens: 0 }, call.lines, some.length);
      result.lines.push(...one.lines);
      result.points.push(...one.points);
    }
  } catch (e) {
    throw problem(e);
  }
  return { ...result, points: result.points.slice(0, 5), inputTokens: 0, outputTokens: 0 };
}
