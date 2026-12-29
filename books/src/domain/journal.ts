import { Money, dec, isDecimalText, minorUnits } from './money';
import type { Account } from './accounts';
import { findAccount } from './accounts';

/**
 * Double-entry rules (build spec 5.2):
 * - One financial event = one journal with at least 2 lines.
 * - Each line holds a signed base-currency amount: debit positive, credit negative.
 * - The lines of a journal add up to exactly zero.
 * - Posted journals are never edited. A correction is a reversal plus a new journal.
 * - Each posted journal stores the fingerprint (SHA-256) of the one before it, so any
 *   later edit made straight in the database breaks the chain and shows up in Health.
 */

export type JournalSource = 'OPENING_BALANCE' | 'MANUAL' | 'REVERSAL';

export interface JournalLine {
  lineNo: number;
  accountCode: string;
  description: string;
  /** Signed base-currency (SGD) amount: debit +, credit −. */
  amount: string;
  /** Signed amount in the transaction currency. */
  amountTx: string;
  currency: string;
  /** Rate used to convert amountTx into amount (10 decimals). "1" for SGD. */
  fxRate: string;
}

export interface JournalDraft {
  date: string; // YYYY-MM-DD, accounting date (no time zone)
  narration: string;
  source: JournalSource;
  sourceRef?: string;
  reversesId?: string;
  lines: JournalLine[];
}

export interface Journal extends JournalDraft {
  id: string;
  number: number; // gapless, sequential
  postedAt: string; // ISO timestamp (UTC)
  reversedById?: string;
  prevHash: string;
  hash: string;
}

export const GENESIS_HASH = '0'.repeat(64);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function line(
  lineNo: number,
  accountCode: string,
  amount: string,
  description = '',
): JournalLine {
  return { lineNo, accountCode, description, amount, amountTx: amount, currency: 'SGD', fxRate: '1' };
}

/** Returns a list of problems. An empty list means the journal may be posted. */
export function validateJournal(
  draft: JournalDraft,
  chart: Account[],
  lockDate?: string,
  baseCurrency = 'SGD',
): string[] {
  const errors: string[] = [];
  if (!DATE.test(draft.date) || Number.isNaN(Date.parse(draft.date))) {
    errors.push(`Date "${draft.date}" is not a valid YYYY-MM-DD date.`);
  }
  if (lockDate && draft.date <= lockDate) {
    errors.push(`The financials are locked up to ${lockDate}. Change the lock date in Settings to post on ${draft.date}.`);
  }
  if (draft.lines.length < 2) errors.push('A journal needs at least two lines.');

  let total = Money.zero(baseCurrency);
  const dp = minorUnits(baseCurrency);
  for (const l of draft.lines) {
    if (!findAccount(chart, l.accountCode)) {
      errors.push(`Line ${l.lineNo}: account ${l.accountCode} is not in the chart of accounts.`);
    }
    if (!isDecimalText(l.amount) || !isDecimalText(l.amountTx) || !isDecimalText(l.fxRate)) {
      errors.push(`Line ${l.lineNo}: amounts must be plain decimal text.`);
      continue;
    }
    if (dec(l.amount).decimalPlaces() > dp) {
      errors.push(`Line ${l.lineNo}: ${l.amount} has more than ${dp} decimals.`);
    }
    if (dec(l.amount).isZero()) errors.push(`Line ${l.lineNo}: zero amount.`);
    total = total.plus(Money.of(l.amount, baseCurrency));
  }
  if (!total.isZero()) {
    errors.push(`Debits and credits are out by ${total.toString()}. A journal must add up to exactly 0.`);
  }
  return errors;
}

/** An exact mirror of a posted journal (build spec 5.4: voids post a reversal). */
export function buildReversal(original: Journal, date: string, reason: string): JournalDraft {
  return {
    date,
    narration: `Reversal of J-${pad(original.number)}: ${reason}`,
    source: 'REVERSAL',
    reversesId: original.id,
    lines: original.lines.map((l) => ({
      ...l,
      amount: Money.of(l.amount).negated().toString(),
      amountTx: Money.of(l.amountTx, l.currency).negated().toString(),
    })),
  };
}

export function pad(n: number): string {
  return String(n).padStart(6, '0');
}

/** JSON with sorted keys, so the same journal always produces the same fingerprint. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** The fields that a fingerprint covers. reversedById is left out: it is set later. */
function sealedPart(j: Omit<Journal, 'hash' | 'reversedById'> | Journal) {
  return {
    id: j.id, number: j.number, date: j.date, narration: j.narration, source: j.source,
    sourceRef: j.sourceRef, reversesId: j.reversesId, postedAt: j.postedAt,
    prevHash: j.prevHash, lines: j.lines,
  };
}

export async function seal(
  draft: JournalDraft,
  meta: { id: string; number: number; postedAt: string; prevHash: string },
): Promise<Journal> {
  const unsealed = { ...draft, ...meta };
  const hash = await sha256Hex(canonicalJson(sealedPart(unsealed)));
  return { ...unsealed, hash };
}

export interface ChainReport {
  ok: boolean;
  problems: string[];
}

/** Checks numbering has no gaps and every fingerprint still matches. */
export async function verifyChain(journals: Journal[]): Promise<ChainReport> {
  const problems: string[] = [];
  const sorted = [...journals].sort((a, b) => a.number - b.number);
  let prev = GENESIS_HASH;
  for (let i = 0; i < sorted.length; i++) {
    const j = sorted[i]!;
    if (j.number !== i + 1) problems.push(`Journal numbering jumps to J-${pad(j.number)} (expected J-${pad(i + 1)}).`);
    if (j.prevHash !== prev) problems.push(`J-${pad(j.number)} does not point to the journal before it.`);
    const expected = await sha256Hex(canonicalJson(sealedPart(j)));
    if (expected !== j.hash) problems.push(`J-${pad(j.number)} was changed after it was posted.`);
    prev = j.hash;
  }
  return { ok: problems.length === 0, problems };
}

export function journalTotal(j: JournalDraft): Money {
  return Money.sum(j.lines.map((l) => Money.of(l.amount)));
}
