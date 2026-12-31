import {
  addAnswer, finish, markUnseen, newReading, readTurns, TURN_QUESTION, values, writeQuestion, type Question, type Reading, type Turn,
} from './answer';
import {
  buildMatchRequest, ClaudeError, MATCH_SYSTEM, readMatches, type ClaudeResult, type LineForClaude, type MatchResult, type PaymentForClaude,
} from './claude';
import { openSource, type Page, type Sight, type Source } from './pages';
import type { ReadCall } from './reading';

/**
 * Reads a document a few pages at a time, one question after the other, with
 * whichever AI answers: `ask` is all that differs between them. An answer that
 * was already given is not asked for twice (see openrouter.ts, reading.claude.ts).
 */

export interface Asker {
  ask(prompt: string, more: { images?: Blob[]; onText?: (soFar: string) => void; onWait?: (text: string) => void }): Promise<{ text: string; truncated: boolean; inputTokens?: number; outputTokens?: number }>;
  maxPictures: number;
  sight: Sight;
}

const PAGES_AT_ONCE = 5;
const TEXT_AT_ONCE = 60_000;
const CUT = 'This part of the document is too long to read. Split the file into smaller ones (for example one month per file) and drop them one at a time.';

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

interface Used { inputTokens: number; outputTokens: number }
const count = (used: Used, a: { inputTokens?: number; outputTokens?: number }) => { used.inputTokens += a.inputTokens ?? 0; used.outputTokens += a.outputTokens ?? 0; };

async function turnsOf(source: Source, asker: Asker, call: ReadCall, used: Used): Promise<Map<number, Turn>> {
  const turns = new Map<number, Turn>();
  for (let i = 0; i < source.scans.length; i += asker.maxPictures) {
    const some = source.scans.slice(i, i + asker.maxPictures);
    call.onProgress(0, 'Checking which way up the pages are');
    const images: Blob[] = [];
    for (const n of some) images.push(await source.look(n));
    const answer = await asker.ask(TURN_QUESTION(some.length), { images, onWait: (t) => call.onProgress(0, t) });
    count(used, answer);
    readTurns(answer.text, some.length).forEach((t, k) => turns.set(some[k]!, t));
  }
  return turns;
}

export async function readDocument(call: ReadCall, asker: Asker): Promise<ClaudeResult[]> {
  let source: Source | null = null;
  const used: Used = { inputTokens: 0, outputTokens: 0 };
  try {
    call.onProgress(0, 'Opening the file');
    source = await openSource(call.file, call.signal, asker.sight);
    const turns = await turnsOf(source, asker, call, used);

    const pages: Page[] = [];
    for (let n = 1; n <= source.pageCount; n++) {
      if (call.signal.aborted) throw new ClaudeError('Stopped.', true);
      if (source.pageCount > 1) call.onProgress(0, `Preparing page ${n} of ${source.pageCount}`);
      const page = await source.read(n, turns.get(n) ?? 0);
      if (!page.pictures.length) { if (page.text?.trim()) pages.push(page); continue; }
      // Where only a few pictures fit in one question, the strips of a page go one after the other.
      for (let i = 0; i < page.pictures.length; i += asker.maxPictures) pages.push({ ...page, text: i ? null : page.text, pictures: page.pictures.slice(i, i + asker.maxPictures) });
    }

    const reading = newReading();
    for (const some of group(pages, asker.maxPictures)) await readPages(some, reading, source.pageCount, asker, call, used);
    const text = source.scans.length ? null : pages.map((p) => p.text ?? '').join('\n');
    return finish(reading).map((read, i) => {
      if (text !== null) markUnseen(read, text);
      return { read, inputTokens: i ? 0 : used.inputTokens, outputTokens: i ? 0 : used.outputTokens };
    });
  } finally {
    source?.close();
  }
}

const rowsIn = (r: Reading) => r.tables.reduce((n, t) => n + t.rows.length, 0);

async function readPages(pages: Page[], reading: Reading, pageCount: number, asker: Asker, call: ReadCall, used: Used): Promise<void> {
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
    const answer = await asker.ask(writeQuestion(question), {
      images, onWait: (t) => call.onProgress(0, `${where}. ${t}`),
      onText: (soFar) => say(brought + (soFar.match(/^\s*\["/gm)?.length ?? 0), soFar.length),
    });
    count(used, answer);
    const added = addAnswer(reading, answer.text);
    brought += added;
    if (!answer.truncated) {
      if (!values(answer.text).length) throw new ClaudeError('The answer could not be read as a table. Try again.');
      return;
    }
    if (!added || round === 5) throw new ClaudeError(CUT);
    question.before = reading;
    question.resume = true;
  }
}

// ---------- matching payments to the Monthly tracker ----------

export async function matchPayments(call: { lines: LineForClaude[]; payments: PaymentForClaude[] }, asker: Pick<Asker, 'ask'>, atOnce: number): Promise<MatchResult & Used> {
  const result: MatchResult & Used = { lines: [], points: [], inputTokens: 0, outputTokens: 0 };
  for (let i = 0; i < call.payments.length; i += atOnce) {
    const some = call.payments.slice(i, i + atOnce);
    const request = buildMatchRequest('', call.lines, some) as { messages: { content: { text: string }[] }[] };
    const answer = await asker.ask([
      MATCH_SYSTEM, request.messages[0]!.content[0]!.text,
      'Answer only with JSON of this shape, without a code fence: {"matches":[{"payment":1,"line":"L1"},{"payment":2,"line":"none"},{"payment":3,"line":"unsure"}],"points":["…"]}',
    ].join('\n\n'), {});
    count(result, answer);
    const found = values(answer.text).find((v) => typeof v === 'object' && v !== null && 'matches' in v);
    const one = readMatches({ text: found ? JSON.stringify(found) : '', stopReason: answer.truncated ? 'max_tokens' : 'end_turn', inputTokens: 0, outputTokens: 0 }, call.lines, some.length);
    result.lines.push(...one.lines);
    result.points.push(...one.points);
  }
  return { ...result, points: result.points.slice(0, 5) };
}
