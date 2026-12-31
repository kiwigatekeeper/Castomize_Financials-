import { use, type Sample, type SampleError } from '../claude/bridge';
import { ClaudeError, type ClaudeResult, type LineForClaude, type MatchResult, type PaymentForClaude } from './claude';
import { CLAUDE_SIGHT } from './pages';
import { matchPayments, readDocument } from './read-pages';
import type { ReadCall } from './reading';

/**
 * Takes the place of reading.ts in the copy that runs inside Claude: files are
 * read on the person's own Claude plan, with no API key. Each question is asked
 * once; one that fails stops the reading, and trying again does not ask twice
 * what was already answered (answers are kept a while).
 */

export type { ReadCall };

const PICTURES_AT_ONCE = 8;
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

export async function readFile(call: ReadCall): Promise<ClaudeResult[]> {
  const sample = await asker();
  try {
    const limits = await sample.limits().catch(() => null);
    if (!limits?.images) throw new ClaudeError('This view cannot show pictures to Claude. Open the page on claude.ai in a browser.');
    return await readDocument(call, {
      maxPictures: Math.max(1, Math.min(limits.images.maxCount, PICTURES_AT_ONCE)), sight: CLAUDE_SIGHT,
      ask: (prompt, { images, onText }) => sample(prompt, {
        images, signal: call.signal, modelTier: onText ? undefined : 'default', cache: memory(call.again),
        onText: onText && (({ text }) => onText(text)),
      }),
    });
  } catch (e) {
    throw call.signal.aborted ? new ClaudeError('Stopped.', true) : problem(e);
  }
}

export async function matchLines(call: { lines: LineForClaude[]; payments: PaymentForClaude[]; signal: AbortSignal }): Promise<MatchResult & { inputTokens: number; outputTokens: number }> {
  const sample = await asker();
  try {
    return await matchPayments(call, { ask: (prompt) => sample(prompt, { signal: call.signal, cache: false }) }, PAYMENTS_AT_ONCE);
  } catch (e) {
    throw problem(e);
  }
}
