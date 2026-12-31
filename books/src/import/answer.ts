import { isAbout, isWhat, type About, type What } from '../domain/figures';
import { cellText, parseAmount } from './any';
import { checkBalance } from './balance';
import { BILL_COLUMNS, clean, ClaudeError, EXACTLY, KINDS_PAYMENTS, readReply, TITLE_AND_CURRENCY, TX_COLUMNS, type ClaudeRead } from './claude';

/**
 * Asking an AI with one text and a few pictures, and getting one text back: how
 * Gemma 4 is asked through OpenRouter, and Claude from inside a Claude page.
 * There is no fixed answer format and an answer can be cut short, so a document
 * is read a few pages at a time and each line of the answer stands on its own.
 * This file writes the questions and puts the answers together; it touches
 * neither the page nor the network.
 */

// ---------- the question ----------

/** One picture as the AI sees it. */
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

/** Statements and key figures: what each line is comes back too, so the figures can go to the right section. */
const KIND_TABLE = `- "table" when the document gives figures by period or at a date: a P&L, a balance sheet, a cash flow statement, a budget, an annual report, an investor report or presentation. Give one table per statement, never two statements in one table. Its heading also has:
  "about": "income" (P&L, budget), "balance" (balance sheet), "cashflow" (cash flow statement), "metrics" (single key figures: cash in the bank, recurring revenue, customers, headcount, runway…) or "other".
  "company": the company's name as printed.
  "times": 1, or 1000 when amounts are printed in thousands ("S$'000", "in thousands"), or 1000000 when in millions.
  "columns": "Line", "What", then each period heading exactly as printed.
  "periods": for each period column, in order: {"end":"YYYY-MM-DD","months":12,"plan":false}. "end" is the last day of the period, or the date itself. "months" is how long it covers: 12 for a year, 3 for a quarter, 9 for nine months, 1 for a month, null for figures at a date. "plan" is true for a budget, a forecast or a target.
  One row per printed line, in order, with amounts as printed (plain numbers, a dot for decimals, a leading minus for a negative or an amount in brackets). Leave out percentages of revenue, changes against last year and notes numbers.
  "What" says what the line is, with one of these words:
  for "income": "revenue", "grant" (government grants), "other-income", "cost-of-sales", "staff", "research", "rent" (rent and utilities), "fees" (legal, audit, professional), "marketing" (sales, marketing, travel), "other-cost", "depreciation", "finance-cost", "interest-income", "fx" (exchange differences), "tax", "total" (any subtotal or total: gross profit, total expenses, EBITDA, profit before tax, net profit).
  for "balance": "cash" (cash and bank), "current-asset", "fixed-asset", "current-liability", "long-liability", "equity", "total".
  for "cashflow": "operating", "investing", "financing", "opening-cash", "closing-cash", "total" (net cash from each activity, net change).
  for "metrics": "cash", "amount", "count", "percent", "months". Here write amounts in full (1200000 for "S$1.2m", with "times":1) and percentages as plain numbers (35 for 35%).
  When a statement is printed twice, as a summary and in detail, give only the detailed one. From a chart, give only figures printed as numbers: never judge the height of a bar.
  Example:
  {"kind":"table","title":"Income statement","currency":"SGD","about":"income","company":"Acme Pte Ltd","times":1000,"columns":["Line","What","FY2024","FY2025"],"periods":[{"end":"2024-12-31","months":12,"plan":false},{"end":"2025-12-31","months":12,"plan":false}]}
  ["Sales","revenue","410","655"]
  ["Cost of goods sold","cost-of-sales","-180","-262"]
  ["Gross profit","total","230","393"]`;

const FORMAT = `Answer in JSON lines: one JSON value per line, no other text, no code fence.
1. For each table, first its heading: {"kind":"…","title":"…","currency":"…","columns":["…"]} and, for kind "table", what is asked above.
2. Then one line per row: an array of strings, one per column, an empty string for an empty cell: ["…","…"]
3. After the last row of the table: {"opening":"…","closing":"…","notes":"…"}
   "opening" and "closing": only for a bank or card statement, the opening and closing balances printed on these pages, as plain numbers (null when they are not on these pages).
   "notes": one or two plain sentences on anything left out, unreadable or uncertain, otherwise an empty string.
Start another table, with its own heading, when the document holds several accounts, cards or currencies, or documents of different kinds; then end each title with what tells them apart, such as the currency or the last digits.`;

const list = (pages: number[]) => (pages.length === 1 ? `page ${pages[0]}` : `pages ${pages[0]} to ${pages.at(-1)}`);

export function writeQuestion(q: Question): string {
  const out: string[] = [
    'You read financial documents for the bookkeeping app of a small company: bank and card statements, receipts, bills, invoices, profit and loss statements, budgets and balance sheets. You turn them into tables.',
    EXACTLY, `Choose "kind":\n${KINDS_PAYMENTS}\n${KIND_TABLE}`, TITLE_AND_CURRENCY, FORMAT,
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

const heading = (t: Table) => JSON.stringify({
  kind: t.kind, title: t.title, currency: t.currency,
  ...(t.about ? { about: t.about, company: t.company, times: t.times } : {}), columns: t.columns,
  ...(t.about ? { periods: t.columns.filter((c) => !same(c, 'What')).slice(1).map((c) => t.periods[c] ?? { end: null, months: null, plan: false }) } : {}),
});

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

interface PeriodRead { end: string | null; months: number | null; plan: boolean }
interface Table {
  kind: ClaudeRead['kind']; title: string; currency: string | null; columns: string[]; rows: string[][]; opening: string | null; closing: string | null; notes: string[];
  /** Only for kind "table". */
  about?: About; company: string; times: number;
  /** What each period column covers, by its heading. */
  periods: Record<string, PeriodRead>;
}

/** "Cost of sales" and "cost_of_sales" are both "cost-of-sales". */
const wordOf = (v: unknown) => clean(v).toLowerCase().replace(/[\s_]+/g, '-');
const isoDay = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) && !Number.isNaN(Date.parse(v.slice(0, 10))) ? v.slice(0, 10) : null);
function periodRead(v: unknown): PeriodRead {
  const o = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;
  const months = Number(o.months);
  return { end: isoDay(o.end), months: o.months !== null && Number.isInteger(months) && months > 0 && months <= 24 ? months : null, plan: o.plan === true };
}

/** Everything read so far from one document. */
export interface Reading { tables: Table[]; notes: string[] }
export const newReading = (): Reading => ({ tables: [], notes: [] });

const KIND = new Set(['transactions', 'bill', 'sale', 'table']);
const COLUMNS: Record<string, string[]> = { transactions: TX_COLUMNS, sale: TX_COLUMNS, bill: BILL_COLUMNS };
const same = (a: string, b: string) => a.replace(/\s+/g, ' ').trim().toLowerCase() === b.replace(/\s+/g, ' ').trim().toLowerCase();

/** Adds one answer to what was read before. Returns how many rows it brought. */
export function addAnswer(reading: Reading, text: string): number {
  // A whole answer wrapped in one list or object is unwrapped; a row is a list too, but of plain values.
  const items: unknown[] = [];
  const unwrap = (v: unknown): void => {
    if (Array.isArray(v) && v.some((x) => typeof x === 'object' && x !== null)) { v.forEach(unwrap); return; }
    const o = (typeof v === 'object' && v !== null && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
    if (Array.isArray(o.tables)) { o.tables.forEach(unwrap); return; }
    items.push(v);
    if (typeof o.kind === 'string' && Array.isArray(o.rows)) {
      o.rows.forEach((r) => items.push(r));
      if (o.notes || o.opening || o.closing) items.push({ opening: o.opening, closing: o.closing, notes: o.notes });
    }
  };
  values(text).forEach(unwrap);
  let table = reading.tables.at(-1);
  let from = (table?.columns ?? []).map((_, i) => i);
  let added = 0;
  const before = new Map(reading.tables.map((t) => [t, t.rows.length]));

  for (const item of items) {
    // A row given as {"Line":"Sales","FY2025":"655"} instead of a list.
    const named = table && !Array.isArray(item) && typeof item === 'object' && item !== null && !('kind' in item)
      && table.columns.filter((c) => c in item).length >= 2 ? table.columns.map((c) => (item as Record<string, unknown>)[c] ?? '') : null;
    if (Array.isArray(item) || named) {
      if (!table) continue;
      const row: string[] = table.columns.map(() => '');
      let cells: unknown[] = named ?? item as unknown[];
      if (named) { cells.forEach((cell, i) => { row[i] = clean(cell); }); cells = []; }
      // The word for the line came although the heading forgot its column.
      else if (table.about && cells.length > from.length && isWhat(wordOf(cells[1]))) cells = [cells[0], ...cells.slice(2)];
      cells.forEach((cell, i) => { const to = from[i]; if (to !== undefined && to >= 0) row[to] = clean(cell); });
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
      table = known ?? { kind, title, currency, columns: [...COLUMNS[kind] ?? given], rows: [], opening: null, closing: null, notes: [], company: '', times: 1, periods: {} };
      if (!known) reading.tables.push(table);
      table.currency ??= currency;
      const columns = table.columns;
      if (kind === 'table') {
        // Later pages may bring more periods; the first column is always the name of the line.
        from = given.map((c, i) => (i === 0 ? 0 : columns.findIndex((x, j) => j > 0 && same(x, c))));
        from = from.map((to, i) => (to === -1 ? columns.push(given[i]!) - 1 : to));
        if (isAbout(o.about)) {
          table.about ??= o.about;
          table.company ||= clean(o.company, 80);
          if (!known) table.times = [1000, 1_000_000].includes(Number(o.times)) ? Number(o.times) : 1;
          const periods = Array.isArray(o.periods) ? o.periods : [];
          given.filter((c, i) => i > 0 && !same(c, 'What')).forEach((c, i) => { table!.periods[columns.find((x) => same(x, c)) ?? c] ??= periodRead(periods[i]); });
        }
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

/** The finished tables, through the same checks as an answer of the API. */
export function finish(reading: Reading): ClaudeRead[] {
  const tables = reading.tables.filter((t) => t.rows.length);
  if (!tables.length) throw new ClaudeError(reading.tables.length ? 'No figures were found in this document.' : 'No table was found in this document.');
  return tables.map((t, i) => {
    const notes = [...new Set([...t.notes, ...(i === 0 ? reading.notes : [])])].join(' ');
    // What each line is goes in a list of its own, so the grid holds only names and figures.
    const at = t.columns.findIndex((c, k) => k > 0 && same(c, 'What'));
    const rows = t.rows.filter((r) => r.some((c, k) => c && k !== at));
    const without = (r: string[]) => (at === -1 ? r : r.filter((_, k) => k !== at));
    const plain = { ...t, notes, columns: without(t.columns), rows: rows.map(without) };
    const read = readReply({ text: JSON.stringify(plain), stopReason: 'end_turn', inputTokens: 0, outputTokens: 0 });
    if (t.kind === 'table' && t.about) {
      read.figures = {
        about: t.about, company: t.company, times: t.times,
        periods: plain.columns.slice(1).map((c) => t.periods[c] ?? { end: null, months: null, plan: false }),
        what: rows.map((r) => { const w = wordOf(r[at]); return isWhat(w) ? w as What : null; }),
        unseen: [],
      };
    }
    const check = t.kind === 'transactions' ? checkBalance(t) : undefined;
    return check ? { ...read, check } : read;
  });
}

// ---------- is every figure really in the document? ----------

const SCALES: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, mn: 1e6, mil: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9 };

/** Every number printed in a text, as an amount without its sign: "S$1.2m" gives both 1.2 and 1200000. */
export function numbersIn(text: string): Set<number> {
  const found = new Set<number>();
  for (const m of text.matchAll(/(\d[\d,.'’\u00a0\u202f]*)(?:\s?(k|thousand|mn|mil|million|m|bn|billion|b)\b)?/gi)) {
    const v = parseAmount(m[1]!.replace(/[.,'’\s]+$/, '').replace(/['’\s]/g, ''));
    if (v === null) continue;
    const n = Math.abs(Number(v));
    found.add(n);
    // Rounded: 1.1 x 1000000 is 1100000.0000000001 for a computer.
    const scale = m[2] && SCALES[m[2].toLowerCase()];
    if (scale) found.add(Math.round(n * scale * 100) / 100);
  }
  return found;
}

/**
 * Figures an AI gave that are nowhere in the document's own text, as "row|column".
 * A small model sometimes invents or shifts a digit: those are shown as doubtful.
 */
export function markUnseen(read: ClaudeRead, text: string): void {
  if (!read.figures) return;
  const printed = numbersIn(text);
  read.grid.rows.slice(1).forEach((row, r) => row.slice(1).forEach((cell, c) => {
    const v = parseAmount(cell);
    if (v !== null && Number(v) !== 0 && !printed.has(Math.abs(Number(v)))) read.figures!.unseen.push(`${r}|${c}`);
  }));
}

