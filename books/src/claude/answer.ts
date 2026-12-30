import { Money } from '../domain/money';
import { cellText, parseAmount } from '../import/any';
import { BILL_COLUMNS, clean, ClaudeError, EXACTLY, KINDS, readReply, TITLE_AND_CURRENCY, TX_COLUMNS, type ClaudeRead } from '../import/claude';

/**
 * Asking Claude from inside a Claude page is simpler than the API: one text and
 * a few pictures go in, one text comes out. There is no fixed answer format and
 * an answer can be cut short, so a document is read a few pages at a time and
 * each line of the answer stands on its own. This file writes the questions and
 * puts the answers together; it touches neither the page nor the network.
 */

// ---------- the question ----------

/** One picture as Claude sees it. */
export interface PictureNote { page: number; part: number; parts: number; repeats: boolean }

export interface Question {
  fileName: string;
  company?: string;
  pageCount: number;
  /** The pages of this question, with their text where the file has one. */
  pages: { number: number; text: string | null }[];
  pictures: PictureNote[];
  /** What was read so far, when these are not the first pages. */
  before: Reading | null;
  /** The answer about these same pages was cut short: go on after the last row. */
  resume: boolean;
}

const FORMAT = `Answer in JSON lines: one JSON value per line, no other text, no code fence.
1. For each table, first its heading: {"kind":"…","title":"…","currency":"…","columns":["…"]}
2. Then one line per row: an array of strings, one per column, an empty string for an empty cell: ["…","…"]
3. After the last row of the table: {"opening":"…","closing":"…","notes":"…"}
   "opening" and "closing": only for a bank or card statement, the opening and closing balances printed on these pages, as plain numbers (null when they are not on these pages).
   "notes": one or two plain sentences on anything left out, unreadable or uncertain, otherwise an empty string.
Most documents are one table. Start another one, with its own heading, when the document holds several accounts, cards or currencies, or documents of different kinds; then end each title with what tells them apart, such as the currency or the last digits.`;

const list = (pages: number[]) => (pages.length === 1 ? `page ${pages[0]}` : `pages ${pages[0]} to ${pages.at(-1)}`);

export function writeQuestion(q: Question): string {
  const out: string[] = [
    'You read financial documents for the bookkeeping app of a small company: bank and card statements, receipts, bills, invoices, profit and loss statements, budgets and balance sheets. You turn them into tables.',
    EXACTLY, KINDS, TITLE_AND_CURRENCY, FORMAT,
    `The document is ${JSON.stringify(clean(q.fileName, 120))}.${q.company ? ` The company is ${JSON.stringify(clean(q.company, 80))}.` : ''}${q.pageCount > 1 ? ` It has ${q.pageCount} pages; here you read ${list(q.pages.map((p) => p.number))}.` : ''}`,
  ];

  if (q.pictures.length) {
    const lines = q.pictures.map((p, i) => {
      const where = p.parts > 1 ? `, part ${p.part} of ${p.parts} from top to bottom` : '';
      return `Picture ${i + 1}: page ${p.page}${where}${p.repeats ? ' (the pale strip at its top repeats the end of the previous picture: use it only to complete a line cut in two, never give its lines again)' : ''}`;
    });
    out.push(`What the pictures show:\n${lines.join('\n')}`);
  }
  const texts = q.pages.filter((p) => p.text);
  if (texts.length) {
    out.push(`The file also holds its text, given here with the columns kept in place. Take the wording and the figures from it, and use the pictures to see which column a figure is in. Where the two disagree, trust the pictures.\n${texts.map((p) => `<page number="${p.number}">\n${p.text!.replace(/<(?=\/?page\b)/g, '(')}\n</page>`).join('\n')}`);
  }

  const last = q.before?.tables.at(-1);
  if (last) {
    const rows = last.rows.slice(-3).map((r) => JSON.stringify(last.columns.map((_, i) => r[i] ?? ''))).join('\n');
    out.push(q.resume
      ? `You already gave the table below for these same pages, and were cut off. Its last rows were:\n${heading(last)}\n${rows || '(no row yet)'}\nRepeat that heading line exactly, then give only the rows that come after the last one above.`
      : `The pages before these gave the table below. Its last rows were:\n${heading(last)}\n${rows}\nIf these pages carry on with it, repeat that heading line exactly, then give only the rows of these pages.${last.kind === 'bill' ? ' If the last bill above goes on here, give its row again, complete.' : ''} If they start something else, use a new heading. If they hold nothing to transcribe, answer only {"notes":""}.`);
  }
  return out.join('\n\n');
}

const heading = (t: Table) => JSON.stringify({ kind: t.kind, title: t.title, currency: t.currency, columns: t.columns });

// ---------- which way up is a scan? ----------

export type Turn = 0 | 90 | 180 | 270;

export const TURN_QUESTION = (n: number) => `Each of these ${n === 1 ? 'one picture is a page' : `${n} pictures is one page`} of a scanned document. For each one, look at the letters and say towards which edge of the picture their tops point: "top" when the text can be read normally, "bottom" when it is upside down, "left" or "right" when it lies on its side. Answer only with a JSON array of ${n} word${n === 1 ? '' : 's'}, in the order of the pictures, for example ["top"${n > 1 ? ',"bottom"' : ''}].`;

/** How far to turn each page clockwise. Anything unclear is left as it is. */
export function readTurns(text: string, n: number): Turn[] {
  const words = values(text).flat().filter((v): v is string => typeof v === 'string');
  if (words.length !== n) return Array.from({ length: n }, () => 0);
  const by: Record<string, Turn> = { bottom: 180, left: 90, right: 270 };
  return words.map((w) => by[w.toLowerCase()] ?? 0);
}

// ---------- the answer ----------

/** Every complete JSON object or array in a text, in order, whatever stands around them. A last one cut short is left out. */
export function values(text: string): unknown[] {
  const found: unknown[] = [];
  let depth = 0;
  let start = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '\\') i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') {
      if (depth) quoted = true;
    } else if (c === '{' || c === '[') {
      if (depth++ === 0) start = i;
    } else if ((c === '}' || c === ']') && depth && --depth === 0) {
      try { found.push(JSON.parse(text.slice(start, i + 1))); } catch { /* not JSON: skipped */ }
    }
  }
  return found;
}

interface Table { kind: ClaudeRead['kind']; title: string; currency: string | null; columns: string[]; rows: string[][]; opening: string | null; closing: string | null; notes: string[] }

/** Everything read so far from one document. */
export interface Reading { tables: Table[]; notes: string[] }
export const newReading = (): Reading => ({ tables: [], notes: [] });

const KIND = new Set(['transactions', 'bill', 'sale', 'table']);
const COLUMNS: Record<string, string[]> = { transactions: TX_COLUMNS, sale: TX_COLUMNS, bill: BILL_COLUMNS };
const same = (a: string, b: string) => a.replace(/\s+/g, ' ').trim().toLowerCase() === b.replace(/\s+/g, ' ').trim().toLowerCase();

/** Adds one answer to what was read before. Returns how many rows it brought. */
export function addAnswer(reading: Reading, text: string): number {
  // A whole answer wrapped in one list is unwrapped; a row is a list too, but of plain values.
  const items = values(text).flatMap((v) => (Array.isArray(v) && v.some((x) => typeof x === 'object' && x !== null) ? v as unknown[] : [v]));
  let table = reading.tables.at(-1);
  let from = (table?.columns ?? []).map((_, i) => i);
  let added = 0;
  const before = new Map(reading.tables.map((t) => [t, t.rows.length]));

  for (const item of items) {
    if (Array.isArray(item)) {
      if (!table) continue;
      const row: string[] = table.columns.map(() => '');
      item.forEach((cell, i) => { const to = from[i]; if (to !== undefined && to >= 0) row[to] = clean(cell); });
      if (!row.some(Boolean)) continue;
      const again = table.kind === 'bill' ? sameBill(table, row, before.get(table) ?? 0) : -1;
      if (again >= 0) { table.rows[again] = row; continue; }
      table.rows.push(row);
      added++;
      continue;
    }
    if (typeof item !== 'object' || item === null) continue;
    const o = item as Record<string, unknown>;
    if (typeof o.kind === 'string' && KIND.has(o.kind)) {
      const given = (Array.isArray(o.columns) ? o.columns : []).map((c) => clean(c, 80));
      const kind = o.kind as Table['kind'];
      const title = clean(o.title, 60);
      const code = clean(o.currency, 3).toUpperCase();
      const currency = /^[A-Z]{3}$/.test(code) ? code : null;
      const known = reading.tables.find((t) => t.kind === kind && (kind === 'bill' || same(t.title, title)) && (t.currency === currency || !currency || !t.currency));
      table = known ?? { kind, title, currency, columns: [...COLUMNS[kind] ?? given], rows: [], opening: null, closing: null, notes: [] };
      if (!known) reading.tables.push(table);
      table.currency ??= currency;
      const columns = table.columns;
      if (kind === 'table') {
        // Later pages may bring more periods; the first column is always the name of the line.
        from = given.map((c, i) => (i === 0 ? 0 : columns.findIndex((x, j) => j > 0 && same(x, c))));
        from = from.map((to, i) => (to === -1 ? columns.push(given[i]!) - 1 : to));
      } else {
        from = given.length ? given.map((c) => columns.findIndex((x) => same(x, c))) : columns.map((_, i) => i);
        if (!from.includes(columns.indexOf('Date')) || !from.some((to) => to >= 0 && /money|total/i.test(columns[to]!))) from = columns.map((_, i) => i);
      }
      continue;
    }
    if (table) {
      const opening = parseAmount(cellText(o.opening as never));
      const closing = parseAmount(cellText(o.closing as never));
      table.opening ??= opening;
      if (closing) table.closing = closing;
    }
    const note = clean(o.notes, 400);
    if (note) (table?.notes ?? reading.notes).push(note);
  }
  return added;
}

/** A bill that runs over two questions comes back a second time, complete. */
function sameBill(t: Table, row: string[], before: number): number {
  const at = (name: string) => t.columns.indexOf(name);
  const [supplier, number, date] = [at('Supplier'), at('Number'), at('Date')];
  return t.rows.findIndex((r, i) => i < before && same(r[supplier]!, row[supplier]!)
    && (r[number] ? same(r[number]!, row[number]!) : i === before - 1 && r[date] === row[date]));
}

/** Follows the money from the opening to the closing balance, as printed on the statement. */
export function checkBalance(t: Pick<Table, 'rows' | 'columns' | 'opening' | 'closing'>): ClaudeRead['check'] {
  if (!t.opening || !t.closing) return undefined;
  const [date, moneyIn, moneyOut, balance] = ['Date', 'Money in', 'Money out', 'Balance'].map((c) => t.columns.indexOf(c)) as [number, number, number, number];
  const amount = (r: string[], c: number) => { const v = parseAmount(r[c] ?? ''); return v ? Money.of(v) : null; };
  const zero = Money.of('0');
  const opening = Money.of(t.opening);
  const closing = Money.of(t.closing);
  const shown = (m: Money) => Number(m.toString()).toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  // A card statement counts the other way round: what is spent adds to what is owed.
  const run = (sign: 1 | -1) => {
    let total = opening;
    let wrong: string | null = null;
    for (const r of t.rows) {
      const change = (amount(r, moneyIn) ?? zero).minus(amount(r, moneyOut) ?? zero);
      total = sign === 1 ? total.plus(change) : total.minus(change);
      const printed = amount(r, balance);
      if (!wrong && printed && !printed.minus(total).isZero()) wrong = r[date] || null;
    }
    return { total, wrong, off: total.minus(closing).abs() };
  };
  const runs = [run(1), run(-1)].sort((a, b) => a.off.compare(b.off));
  const best = runs[0]!;
  if (best.off.isZero()) return { ok: true, text: `The lines add up from the opening balance (${shown(opening)}) to the closing balance (${shown(closing)}) printed on the statement.` };
  return {
    ok: false,
    text: `The lines do not add up to the closing balance printed on the statement: they give ${shown(best.total)}, it says ${shown(closing)}, a difference of ${shown(best.off)}. A line may be missing or misread.${best.wrong ? ` The first balance that does not follow is on ${best.wrong}: start looking there.` : ''}`,
  };
}

/** The finished tables, through the same checks as an answer of the API. */
export function finish(reading: Reading): ClaudeRead[] {
  const tables = reading.tables.filter((t) => t.rows.length);
  if (!tables.length) throw new ClaudeError(reading.tables.length ? 'Claude found no figures in this document.' : 'Claude found no table in this document.');
  return tables.map((t, i) => {
    const notes = [...new Set([...t.notes, ...(i === 0 ? reading.notes : [])])].join(' ');
    const read = readReply({ text: JSON.stringify({ ...t, notes }), stopReason: 'end_turn', inputTokens: 0, outputTokens: 0 });
    const check = t.kind === 'transactions' ? checkBalance(t) : undefined;
    return check ? { ...read, check } : read;
  });
}

