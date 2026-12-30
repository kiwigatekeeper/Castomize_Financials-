import { Money } from '../domain/money';
import { parseAmount, parseDate, type Grid } from './any';
import { checkBalance, type BalanceCheckText } from './balance';
import { TX_COLUMNS } from './claude';

/**
 * Reads a bank or card statement from the text inside a PDF, with no help from
 * outside: every piece of text comes with its place on the page, so the columns
 * can be found from their headings and each amount put under the right one.
 *
 * Banks lay statements out in many ways. What is handled here: a date printed
 * once for several lines, dates without a year, descriptions over several lines,
 * two amount columns or one with signs or CR/DR, balances printed once a day,
 * several accounts or currencies in one file, dates under the description.
 *
 * The result proves itself where it can: amounts must lead from one printed
 * balance to the next. When they don't, the person is told where to look.
 */

/** A piece of text and its box on the page, measured from the top left. */
export interface Piece { x: number; y: number; w: number; h: number; s: string }

export interface Account {
  title: string;
  currency: string | null;
  grid: Grid;
  check?: BalanceCheckText;
  /** Lines with a date that were left out because no amount was found on them. */
  left: number;
}

// ---------- lines and cells ----------

/** Words that stand together, up to the next wide gap. */
export interface Cell { x0: number; x1: number; s: string }
export interface Line { page: number; y: number; h: number; cells: Cell[] }

const CODES = ['SGD', 'USD', 'EUR', 'GBP', 'AUD', 'HKD', 'MYR', 'JPY', 'CNY', 'CNH', 'RMB', 'IDR', 'THB', 'INR', 'NZD', 'CAD', 'CHF', 'PHP', 'VND', 'KRW', 'TWD', 'AED'];
const UNIT = `${CODES.join('|')}|S\\$|US\\$|A\\$|HK\\$|\\$|€|£|¥`;
const AMOUNT_ONLY = new RegExp(`^(?:(?:${UNIT})\\s*)?[-+−–(]?\\s*(?:(?:${UNIT})\\s*)?(?:\\d{1,3}(?:[,.'’\\u00a0\\u202f ]\\d{3})+|\\d+)[.,]\\d{2}\\s*\\)?\\s*(?:${CODES.join('|')}|€|£|CR|DR|C|D|[-+−])?$`, 'i');
export const isAmount = (s: string) => AMOUNT_ONLY.test(s.trim());

/** A printed figure as an exact number: "34,034.49DR" and "50.00D" are negative. */
const figure = (s: string) => parseAmount(s.replace(/(\d\)?)\s*(CR|DR|C|D)$/i, (_, n: string, m: string) => `${n} ${m.length === 1 ? `${m}R` : m}`));

/** One piece can hold a whole line of a typewriter-like statement: wide gaps inside it are column gaps. */
function split(p: Piece): Piece[] {
  if (!/\s{2,}/.test(p.s)) {
    const parts = p.s.trim().split(/\s+/);
    if (parts.length < 2 || !parts.every((t) => isAmount(t) && /[.,]\d{2}\D*$/.test(t))) return [p];
  }
  const unit = p.w / Math.max(1, p.s.length);
  const re = /\s{2,}/.test(p.s) ? /\S+(?:\s\S+)*/g : /\S+/g;
  return [...p.s.matchAll(re)].map((m) => ({ ...p, x: p.x + m.index * unit, w: m[0].length * unit, s: m[0] }));
}

export function toLines(pages: Piece[][]): Line[] {
  const lines: Line[] = [];
  pages.forEach((pieces, page) => {
    const usable = pieces.filter((p) => p.s.trim() !== '').flatMap(split).map((p) => ({ ...p, h: p.h || 9 }));
    const rows: { y: number; h: number; pieces: Piece[] }[] = [];
    for (const p of usable.sort((a, b) => a.y - b.y || a.x - b.x)) {
      const row = rows.at(-1);
      if (row && Math.abs(p.y - row.y) <= Math.max(1.5, Math.min(row.h, p.h) * 0.4)) row.pieces.push(p);
      else rows.push({ y: p.y, h: p.h, pieces: [p] });
    }
    for (const row of rows) {
      const cells: (Cell & { unit: number })[] = [];
      for (const p of row.pieces.sort((a, b) => a.x - b.x)) {
        const s = p.s.replace(/\s+/g, ' ');
        const unit = p.w > 0 ? p.w / Math.max(1, p.s.length) : row.h * 0.5;
        const last = cells.at(-1);
        const gap = last ? p.x - last.x1 : Infinity;
        const wide = Math.max(unit, last?.unit ?? 0, row.h * 0.35);
        // Drawn twice at the same place to look bold.
        if (last && gap < -p.w * 0.8 && last.s.endsWith(s.trim())) continue;
        // A dash standing alone is an empty cell, unless it touches the figure next to it.
        const dash = /^[-–—]$/.test(s.trim()) || /^[-–—]$/.test(last?.s.trim() ?? '');
        if (last && gap < wide * (dash ? 0.9 : 1.7)) {
          const glue = gap < wide * 0.28 && !/\s$/.test(last.s) && !/^\s/.test(s) ? '' : ' ';
          last.s = `${last.s}${glue}${s}`.replace(/\s+/g, ' ');
          last.x1 = Math.max(last.x1, p.x + p.w);
        } else cells.push({ x0: p.x, x1: p.x + p.w, s, unit });
      }
      const clean = cells.map(({ x0, x1, s }) => ({ x0, x1, s: s.trim() })).filter((c) => c.s);
      if (clean.length) lines.push({ page, y: row.y, h: row.h, cells: clean });
    }
  });
  return lines;
}

export const lineText = (l: Line) => l.cells.map((c) => c.s).join('  ');

// ---------- headings ----------

type Role = 'date' | 'value' | 'text' | 'in' | 'out' | 'amount' | 'balance' | 'other';
interface Heading { role: Role; x0: number; x1: number }
interface Layout { page: number; end: number; headings: Heading[]; edges: Partial<Record<Role, number>>; words: string }

const HEADINGS: [Role, RegExp][] = [
  ['value', /value\s*date|date\s*(?:de\s*)?valeur|valeur|posting\s*date|post(?:ed)?\s*date|date\s*posted|effective\s*date/y],
  ['date', /(?:transaction|trans\.?|txn|tran|operation|opération|entry|booking)?\s*date(?:\s*(?:&|and)\s*time)?(?:\s*(?:of\s*transaction|opération|d'opération|de\s*l'opération|comptable))?/y],
  ['amount', /(?:transaction\s*)?(?:amount|montant|amt)/y],
  ['text', /(?:transaction\s*|payment\s*)?(?:descriptions?|details?|particulars|narrative|narration|libell[ée]s?|nature|memo|payee|merchant|remarks?|booking\s*text)(?:\s*(?:of|des?)\s*(?:the\s*)?(?:transactions?|op[ée]rations?))?|transactions?|op[ée]rations?/y],
  ['out', /cheques?\s*\/\s*debits?|withdrawals?|withdrawn|debits?|d[ée]bits?|paid\s*out|money\s*out|outgoing|payments?\s*out|retraits?|amounts?\s*debited/y],
  ['in', /deposits?\s*\/\s*credits?|deposits?|deposited|credits?|cr[ée]dits?|paid\s*in|money\s*in|incoming|payments?\s*in|versements?|amounts?\s*credited/y],
  ['balance', /(?:running\s*|statement\s*|account\s*|available\s*|closing\s*|ledger\s*)?balance|solde/y],
  ['other', /cheque(?:\s*(?:no|number))?\.?|ref(?:erence)?(?:\s*(?:no|number))?\.?|type|code|category|branch|no\.|number|currency/y],
];

/** The headings inside one cell, each with its own place ("Withdrawal Deposit" can be a single piece of text). */
function headingsIn(c: Cell): Heading[] {
  const s = c.s.toLowerCase();
  const unit = (c.x1 - c.x0) / Math.max(1, s.length);
  const found: Heading[] = [];
  let covered = 0;
  for (let i = 0; i < s.length;) {
    if (i > 0 && /[a-zà-ÿ]/.test(s[i - 1]!)) { i++; continue; }
    let best: { role: Role; size: number } | null = null;
    for (const [role, re] of HEADINGS) {
      re.lastIndex = i;
      const m = re.exec(s);
      if (m && m[0].trim() && !/[a-zà-ÿ]/.test(s[i + m[0].length] ?? '') && (!best || m[0].length > best.size)) best = { role, size: m[0].length };
    }
    if (best) { found.push({ role: best.role, x0: c.x0 + i * unit, x1: c.x0 + (i + best.size) * unit }); covered += best.size; i += best.size; } else i++;
  }
  // A sentence that happens to contain "payment" or "balance" is not a heading.
  const rest = s.replace(/\([^)]*\)|sgd|usd|eur|gbp|[^a-zà-ÿ]/g, '').length;
  return found.length && covered >= rest * (s.split(/\s+/).length <= 4 ? 0.35 : 0.55) ? found : [];
}

const NUMERIC: Role[] = ['in', 'out', 'amount', 'balance'];
const overlap = (a: { x0: number; x1: number }, b: { x0: number; x1: number }) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);

/** The heading row that starts at line i, over up to three lines, or null. */
export function headerAt(lines: Line[], i: number): Layout | null {
  const first = lines[i]!;
  if (!first.cells.some((c) => headingsIn(c).some((x) => x.role !== 'other') || /^(?:transaction|trans\.?|value|posting|post|entry|booking)$/i.test(c.s))) return null;
  const cells: Cell[] = [];
  let end = i;
  let best: Layout | null = null;
  for (let k = i; k < Math.min(lines.length, i + 3); k++) {
    const l = lines[k]!;
    if (l.page !== first.page || l.y - lines[Math.max(i, k - 1)]!.y > first.h * 2.2) break;
    if (l.cells.some((c) => isAmount(c.s)) || l.cells.some((c) => leadingDate(c.s))) break;
    for (const c of l.cells) {
      const over = cells.find((x) => overlap(x, c) > 0);
      if (!over) { cells.push({ ...c }); continue; }
      // "Value" above "Date" is one heading; a title above the headings is not part of them.
      const upper = headingsIn(over);
      const own = headingsIn(c);
      const joined = headingsIn({ ...c, s: `${over.s} ${c.s}` });
      if (!own.length && upper.length) continue; // units, or the first words of the list
      if (own.length === 1 && own[0]!.role === 'amount' && upper.length === 1 && (upper[0]!.role === 'in' || upper[0]!.role === 'out')) Object.assign(over, { x0: c.x0, x1: c.x1 });
      else if (joined.length === 1) Object.assign(over, { s: `${over.s} ${c.s}`, x0: own.length ? c.x0 : Math.min(over.x0, c.x0), x1: own.length ? c.x1 : Math.max(over.x1, c.x1) });
      else if (own.length) Object.assign(over, c);
    }
    end = k;
    const headings = cells.flatMap(headingsIn).sort((a, b) => a.x0 - b.x0);
    const roles = new Set(headings.map((x) => x.role));
    const enough = NUMERIC.some((r) => roles.has(r)) && (roles.has('date') || roles.has('value') || roles.has('text')) && roles.size - (roles.has('other') ? 1 : 0) >= 3;
    // A second line that adds nothing is already the first payment.
    const useful = (hs: Heading[]) => hs.filter((x) => x.role !== 'other').length;
    if (enough && (!best || useful(headings) > useful(best.headings))) best = { page: first.page, end, headings, edges: {}, words: cells.map((c) => c.s).join(' ') };
  }
  if (!best) return null;
  const hs = best.headings;
  if (!hs.some((x) => x.role === 'date')) { const v = hs.find((x) => x.role === 'value'); if (v) v.role = 'date'; }
  // "Incoming, Outgoing, Amount": there the amount is the balance after each line.
  if (hs.some((x) => x.role === 'in') && hs.some((x) => x.role === 'out') && !hs.some((x) => x.role === 'balance')) { const a = hs.find((x) => x.role === 'amount'); if (a) a.role = 'balance'; }
  for (const role of ['date', 'text', ...NUMERIC] as Role[]) hs.filter((x) => x.role === role).slice(1).forEach((x) => { x.role = role === 'date' ? 'value' : 'other'; });
  return best;
}

// ---------- dates ----------

const MONTH_WORDS: [string, number][] = [['jan', 1], ['fév', 2], ['fev', 2], ['feb', 2], ['mar', 3], ['avr', 4], ['apr', 4], ['mai', 5], ['may', 5], ['juin', 6], ['jun', 6], ['juil', 7], ['jul', 7], ['aoû', 8], ['aou', 8], ['aug', 8], ['sep', 9], ['oct', 10], ['nov', 11], ['déc', 12], ['dec', 12]];
const MONTH = '(?:jan(?:uary|v(?:ier)?)?|f[ée]v(?:rier|r)?|feb(?:ruary)?|mar(?:ch|s)?|avr(?:il)?|apr(?:il)?|mai|may|juin|june?|juil(?:let)?|july?|ao[ûu]t|aug(?:ust)?|sept?(?:ember|embre)?|oct(?:ober|obre)?|nov(?:ember|embre)?|d[ée]c(?:ember|embre)?)';
const monthOf = (s: string) => MONTH_WORDS.find(([w]) => s.toLowerCase().startsWith(w))?.[1] ?? 0;
const DAY_MONTH = new RegExp(`^(\\d{1,2})(?:st|nd|rd|th|er)?[\\s\\-/.]*(${MONTH})\\.?(?:[\\s\\-/.,']*(\\d{4}|\\d{2})(?![\\d:.,/]))?(?![a-zà-ÿ])`, 'i');
const MONTH_DAY = new RegExp(`^(${MONTH})\\.?\\s*(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?(?![\\d:.,/a-z])`, 'i');
const NUMBERS = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}|\d{2}))?(?![\d/.,-])/;
const ISO = /^(\d{4})[-/.](\d{2})[-/.](\d{2})(?!\d)/;

/** A date as printed: the year may be missing, and "02/07" may be read two ways. */
export interface Printed { a: number; b: number; y: number | null; named: boolean; size: number }

export function leadingDate(s: string): Printed | null {
  let m = ISO.exec(s);
  if (m) return { a: +m[3]!, b: +m[2]!, y: +m[1]!, named: true, size: m[0].length };
  m = DAY_MONTH.exec(s);
  if (m && +m[1]! >= 1 && +m[1]! <= 31) return { a: +m[1]!, b: monthOf(m[2]!), y: year(m[3]), named: true, size: m[0].length };
  m = MONTH_DAY.exec(s);
  if (m && +m[2]! >= 1 && +m[2]! <= 31) return { a: +m[2]!, b: monthOf(m[1]!), y: year(m[3]), named: true, size: m[0].length };
  m = NUMBERS.exec(s);
  if (m && ((+m[1]! <= 31 && +m[2]! <= 12) || (+m[1]! <= 12 && +m[2]! <= 31)) && +m[1]! > 0 && +m[2]! > 0) return { a: +m[1]!, b: +m[2]!, y: year(m[3]), named: false, size: m[0].length };
  return null;
}
const year = (s: string | undefined) => (!s ? null : s.length === 2 ? 2000 + +s : +s);

const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/** The last day the statement covers: the end of its period, or its own date. */
export function statementEnd(text: string, dayFirst = true): string | null {
  const flat = text.replace(/\s+/g, ' ');
  const at = (i: number) => { const p = leadingDate(flat.slice(i)); return p?.y ? toIso(p, dayFirst, null) : null; };
  for (const m of flat.matchAll(/\s(?:to|until|till|through|au|[-–—])\s+(?=[\dA-Za-z])/gi)) {
    const end = at(m.index + m[0].length);
    if (!end) continue;
    // Something that looks like a date must also stand just before "to".
    const before = flat.slice(Math.max(0, m.index - 24), m.index);
    if (/\d/.test(before) && (new RegExp(MONTH, 'i').test(before) || /\d{1,2}[/.-]\d{1,2}/.test(before))) return end;
  }
  for (const m of flat.matchAll(/(?:statement\s*date|date\s*of\s*statement|as\s*(?:at|of|on)|statement\s*(?:for|period)|closing\s*date|date\s*du\s*relev[ée]|arr[êe]t[ée]\s*au)\W{0,6}/gi)) {
    const end = at(m.index + m[0].length);
    if (end) return end;
  }
  // "STATEMENT DATE" above the date, in a box of its own.
  const all = [...flat.matchAll(/(?<![\d/.-])(?=\d{1,2}|[A-Z][a-z]{2})/g)].map((m) => at(m.index)).filter((d): d is string => d !== null);
  if (/statement\s*date/i.test(flat) && all[0]) return all[0];
  return all.sort().at(-1) ?? null;
}

export function toIso(p: Printed, dayFirst: boolean, end: string | null): string | null {
  const [d, m] = p.named || dayFirst ? [p.a, p.b] : [p.b, p.a];
  const make = (y: number) => parseDate(iso(y, m, d));
  if (p.y) return make(p.y) ?? (p.named ? null : parseDate(iso(p.y, d, m)));
  const last = end ?? new Date().toISOString().slice(0, 10);
  const y = +last.slice(0, 4);
  const limit = new Date(Date.parse(last) + 7 * 86_400_000).toISOString().slice(0, 10);
  const same = make(y);
  return same && same <= limit ? same : make(y - 1) ?? same;
}

/** Day first, unless the numbers say otherwise or only the other reading keeps the lines in order. */
function readsDayFirst(dates: Printed[]): boolean {
  const open = dates.filter((d) => !d.named);
  if (open.some((d) => d.a > 12)) return true;
  if (open.some((d) => d.b > 12)) return false;
  const steps = (month: (d: Printed) => number, day: (d: Printed) => number) => {
    let up = 0, down = 0;
    for (let i = 1; i < open.length; i++) {
      const v = (month(open[i]!) - month(open[i - 1]!)) * 40 + day(open[i]!) - day(open[i - 1]!);
      if (v > 0) up++; else if (v < 0) down++;
    }
    return Math.min(up, down);
  };
  return steps((d) => d.b, (d) => d.a) <= steps((d) => d.a, (d) => d.b);
}

// ---------- the walk down the page ----------

interface Tx { date: Printed | null; text: string[]; amounts: Partial<Record<Role, string>>; y: number; page: number; closed: boolean }
interface Raw { rows: Tx[]; opening: string | null; closing: string | null; context: string; words: string }

const OPENING = /\b(?:balance\s*(?:b\/?f|brought\s*f(?:orward|wd)?)|b\/f\s*balance|opening\s*balance|(?:previous|last)\s*(?:statement\s*|month'?s?\s*)?balance|beginning\s*balance|starting\s*balance|balance\s*from\s*(?:previous|last))\b|\b(?:ancien|pr[ée]c[ée]dent)\s*solde|solde\s*(?:pr[ée]c[ée]dent|initial|d['’]ouverture|ant[ée]rieur|report[ée])/i;
const CLOSING = /\b(?:balance\s*(?:c\/?f|carried\s*f(?:orward|wd)?|c\/d)|closing\s*balance|ending\s*balance|new\s*balance|final\s*balance|balance\s*as\s*(?:at|of))\b|\bnouveau\s*solde|solde\s*(?:final|de\s*cl[ôo]ture|cr[ée]diteur|d[ée]biteur|au\s*\d)/i;
/** What a card statement ends with. */
const OWED = /^(?:sub-?\s*total|total\s*(?:amount\s*)?(?:due|owed|outstanding)|statement\s*balance|new\s*balance)\b/i;
const TOTAL = /^(?:grand\s*|sub-?\s*)?total\b|^totaux\b|^total\s*des\b/i;
const MARK = /^(?:CR|DR|C|D)$/i;

const lastAmount = (l: Line) => [...l.cells].reverse().find((c) => isAmount(c.s))?.s ?? null;

/** Where the figures of each numeric column end, measured on the figures themselves. */
function measure(layout: Layout, lines: Line[]): void {
  const columns = layout.headings.filter((x) => NUMERIC.includes(x.role));
  const text = layout.headings.find((x) => x.role === 'text');
  for (const col of columns) {
    const near = lines.flatMap((l) => l.cells).filter((c) => isAmount(c.s) && !(text && Math.abs(c.x0 - text.x0) < 6) && nearest(columns, c) === col).map((c) => c.x1);
    if (!near.length) continue;
    // The most common right edge: figures are lined up on it.
    const at = near.map((x) => ({ x, n: near.filter((o) => Math.abs(o - x) < 2.5).length })).sort((a, b) => b.n - a.n)[0]!;
    if (at.n > 1 || near.length === 1) layout.edges[col.role] = at.x;
  }
}

function nearest(columns: Heading[], c: Cell): Heading {
  const far = (col: Heading) => { const o = overlap(col, c); return o > 0 ? -o : Math.min(Math.abs(col.x1 - c.x1), Math.abs(col.x0 - c.x0), -o); };
  return [...columns].sort((a, b) => far(a) - far(b))[0]!;
}

/** A figure's column: the measured edges first, the nearest heading otherwise. */
function columnOf(layout: Layout, c: Cell): Role {
  const columns = layout.headings.filter((x) => NUMERIC.includes(x.role));
  const lined = columns.map((x) => ({ role: x.role, d: Math.abs((layout.edges[x.role] ?? Infinity) - c.x1) })).sort((a, b) => a.d - b.d)[0];
  return lined && lined.d < 5 ? lined.role : nearest(columns, c).role;
}

/** "…PURCHASE 45.00" printed so close to its amount that they became one cell. */
function peel(layout: Layout, c: Cell): Cell[] {
  const m = /^(.*\S)\s+((?:S\$|US\$|\$|€|£)?[-(−]?\d[\d,.' ]*[.,]\d{2}\)?(?:\s?(?:CR|DR))?)$/i.exec(c.s);
  if (!m || isAmount(c.s)) return [c];
  if (!Object.values(layout.edges).some((e) => Math.abs(e - c.x1) < 3)) return [c];
  const unit = (c.x1 - c.x0) / c.s.length;
  const cut = c.x1 - m[2]!.length * unit;
  return [{ x0: c.x0, x1: cut - unit, s: m[1]! }, { x0: cut, x1: c.x1, s: m[2]! }];
}

export function walk(lines: Line[], card: boolean): Raw[] {
  const accounts: Raw[] = [];
  let layout: Layout | null = null;
  let account: Raw | null = null;
  let tx: Tx | null = null;
  let lastDate: Printed | null = null;
  let live = false;
  /** The payment being read when a page ended: its description can go on under the next heading. */
  let cut: Tx | null = null;
  let running: string | null = null;
  let context: string[] = [];
  let pitch = 12;
  /** Balances of a summary printed above the list. */
  const above = { opening: new Set<string>(), closing: new Set<string>() };

  const fresh = (): Raw => { const a: Raw = { rows: [], opening: null, closing: null, context: context.slice(-14).join('\n'), words: layout?.words ?? '' }; accounts.push(a); lastDate = null; running = null; return a; };
  const amountOf = (t: Tx) => t.amounts.in ?? t.amounts.out ?? t.amounts.amount;

  const headed = new Set(lines.flatMap((l, i) => (headerAt(lines, i) ? [l.page] : [])));
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    // The top of a page (address, account, period) is not part of the list, when the headings come back below it.
    if (i && line.page !== lines[i - 1]!.page && headed.has(line.page)) live = false;
    const header = headerAt(lines, i);
    if (header) {
      const until = lines.findIndex((l, k) => k > header.end && (l.page !== header.page || headerAt(lines, k) !== null));
      measure(header, lines.slice(header.end + 1, until === -1 ? undefined : until));
      // A page can hold too few figures to measure: the same columns were measured on the page before.
      if (layout) for (const x of header.headings) { const old = layout.headings.find((o) => o.role === x.role); if (header.edges[x.role] === undefined && old && Math.abs(old.x1 - x.x1) < 3) header.edges[x.role] = layout.edges[x.role]; }
      layout = header;
      cut = tx && !tx.closed ? tx : null;
      live = true;
      tx = null;
      context.push(header.words);
      if (account && !account.rows.length) account.words = header.words;
      i = header.end;
      continue;
    }
    const whole = lineText(line);
    if (!layout) {
      const at = lastAmount(line);
      const v = at ? figure(at) : null;
      if (v !== null && OPENING.test(whole)) above.opening.add(v); else if (v !== null && CLOSING.test(whole)) above.closing.add(v);
      context.push(whole);
      continue;
    }

    const cells: Cell[] = line.cells.flatMap((c) => peel(layout!, c));
    const dateHead = layout.headings.find((x) => x.role === 'date');
    const textHead = layout.headings.find((x) => x.role === 'text');

    // Dates stand in the date column, sometimes run together with what follows.
    let date: Printed | null = null;
    const words: string[] = [];
    const amounts: Partial<Record<Role, string>> = {};
    for (const [n, c] of cells.entries()) {
      const inDates = dateHead ? (textHead && textHead.x0 > dateHead.x0 ? c.x0 < textHead.x0 - 2 : overlap(dateHead, c) > 0) : n === 0;
      let rest = c.s;
      if (/^[-–—]+$/.test(rest)) continue; // an empty cell
      // A narrow date column can print the year on a line of its own.
      if (inDates && dateHead && tx?.date && /^(?:19|20)\d{2}$/.test(rest) && !tx.closed) { tx.date.y ??= +rest; continue; }
      if (inDates) {
        for (let k = 0; k < 2; k++) {
          const p = leadingDate(rest);
          if (!p) break;
          const isValue = layout.headings.some((x) => x.role === 'value' && x.x0 < (dateHead?.x0 ?? 0)) && !dateHead;
          if (!date && !isValue && (dateHead === undefined || Math.abs(c.x0 - dateHead.x0) < Math.abs(c.x0 - (layout.headings.find((x) => x.role === 'value')?.x0 ?? Infinity)) || k === 1)) date = p;
          rest = rest.slice(p.size).trim();
        }
      } else if (/^\d{1,2}\s?[A-Za-z]{3}|^\d{1,2}[/.-]\d{1,2}/.test(rest) && layout.headings.some((x) => x.role === 'value' && overlap(x, c) > 0)) {
        const p = leadingDate(rest);
        if (p) rest = rest.slice(p.size).trim();
      }
      if (!rest) continue;
      const nearText = textHead && Math.abs(c.x0 - textHead.x0) < 6;
      if (isAmount(rest) && !(nearText && !Object.values(layout.edges).some((e) => Math.abs(e - c.x1) < 3))) {
        const role = columnOf(layout, { ...c, s: rest });
        const mark = cells[n + 1]?.s;
        amounts[role] = mark && MARK.test(mark) ? `${rest} ${mark.length === 1 ? `${mark}R` : mark}` : rest;
      } else if (!MARK.test(rest) || !Object.keys(amounts).length) {
        const head = layout.headings.find((x) => x.role === 'other' && overlap(x, c) > 0);
        if (!head || !textHead) words.push(rest);
      }
    }
    const said = words.join(' ').trim();

    /** The balance on this line. Printed in the debit column, or called a debit balance, it is owed. */
    const balanceHere = (): string | null => {
      const at = amounts.balance ?? lastAmount(line);
      const v = at ? figure(at) : null;
      const owed = /d[ée]biteur|overdrawn/i.test(whole) || (!amounts.balance && amounts.out !== undefined && layout!.headings.some((x) => x.role === 'in') && !layout!.headings.some((x) => x.role === 'balance'));
      return v !== null && owed && !v.startsWith('-') ? Money.of(v).negated().toString() : v;
    };

    if (OPENING.test(whole)) {
      const value = balanceHere();
      tx = null;
      live = true;
      if (value === null) { context.push(whole); continue; }
      const goesOn = account && (running !== null ? running === value : account.closing === value || account.rows.some((t) => t.amounts.balance && figure(t.amounts.balance) === value));
      if (!account || (account.rows.length && !goesOn)) { account = fresh(); account.opening = value; }
      else account.opening ??= account.rows.length ? null : value;
      if (!account.context.includes(whole)) account.context += `\n${whole}`;
      running = value;
      if (date) lastDate = date;
      continue;
    }
    const ends = CLOSING.test(whole) || (card && OWED.test(said || whole));
    if (ends || TOTAL.test(said || whole)) {
      const v = ends || amounts.balance ? balanceHere() : null;
      // After the end of a list, "total amount due" may be the sum of several cards.
      if (v !== null && account && (live || !account.closing)) { account.closing = v; running = v; account.context += `\n${whole}`; }
      tx = null;
      live = false;
      context.push(whole);
      continue;
    }

    const amount = amounts.in ?? amounts.out ?? amounts.amount;
    const before = cut as Tx | null;
    cut = null;
    if (before && !date && !Object.keys(amounts).length && said && textHead && Math.abs(cells[0]!.x0 - textHead.x0) < 12) {
      before.text.push(said);
      Object.assign(before, { y: line.y, page: line.page });
      tx = before;
      continue;
    }
    if (!live && !(date && amount)) { context.push(whole); continue; }
    live = true;
    const gap = tx && tx.page === line.page ? line.y - tx.y : Infinity;

    if (!dateHead && !amount && date?.y && tx && !tx.date) { // the date is printed under the description
      tx.date = date;
      tx.y = line.y;
      continue;
    }
    if (date || (amount && (!tx || amountOf(tx) !== undefined || gap > pitch * 2.6))) {
      if (!amount && !said) { lastDate = date ?? lastDate; continue; }
      if (!account) account = fresh();
      if (date) lastDate = date;
      tx = { date: dateHead ? lastDate : null, text: said ? [said] : [], amounts, y: line.y, page: line.page, closed: false };
      account.rows.push(tx);
      if (amounts.balance) running = figure(amounts.balance);
      continue;
    }
    if (!tx) { context.push(whole); continue; }
    if (gap > Math.max(pitch * 1.9, line.h * 2.4)) { tx.closed = true; }
    if (tx.closed) { context.push(whole); live = tx.page === line.page && gap < pitch * 6; continue; }
    if (amountOf(tx) === undefined || Object.keys(amounts).length) Object.assign(tx.amounts, { ...amounts, ...tx.amounts });
    if (tx.amounts.balance) running = figure(tx.amounts.balance);
    const lone = line.cells.length === 1 && MARK.test(line.cells[0]!.s) ? line.cells[0]!.s : null;
    if (lone) { const role = (['amount', 'in', 'out'] as Role[]).find((r) => tx!.amounts[r]); if (role) tx.amounts[role] += ` ${lone.length === 1 ? `${lone}R` : lone}`; } else if (said) tx.text.push(said);
    if (gap > 3 && gap < pitch * 1.6) pitch = Math.max(8, (pitch * 3 + gap) / 4);
    tx.y = line.y;
  }
  const only = accounts.filter((a) => a.rows.length);
  if (only.length === 1 && above.opening.size === 1 && above.closing.size === 1 && !only[0]!.opening && !only[0]!.closing) { only[0]!.opening = [...above.opening][0]!; only[0]!.closing = [...above.closing][0]!; }
  return accounts;
}

/** Page headers and footers: the same words at the same height on most pages. */
function withoutMargins(lines: Line[], pages: number): Line[] {
  if (pages < 2) return lines;
  const mark = (l: Line) => `${Math.round(l.y / 6)}|${lineText(l).replace(/\d+/g, '#')}`;
  const seen = new Map<string, Set<number>>();
  const foot = Math.max(...lines.map((l) => l.y));
  // A footer stands apart: the last line of a description at the bottom of a page does not.
  const apart = (a: Line | undefined, b: Line | undefined) => !a || !b || a.page !== b.page || Math.abs(a.y - b.y) > Math.max(a.h, b.h) * 1.7;
  const edge = (l: Line): boolean => { const i = lines.indexOf(l); return l.y < foot * 0.1 || (l.y > foot * 0.9 && (apart(lines[i - 1], l) || edge(lines[i - 1]!))); };
  for (const l of lines) seen.set(mark(l), (seen.get(mark(l)) ?? new Set()).add(l.page));
  return lines.filter((l) => !edge(l) || seen.get(mark(l))!.size < Math.max(2, pages * 0.6) || l.cells.some((c) => isAmount(c.s) || headingsIn(c).length) && !/\bpage\b/i.test(lineText(l)));
}

// ---------- from the walk to a table ----------

const CARD = /credit\s*limit|minimum\s*(?:payment|amount\s*due|due)|payment\s*due\s*date|credit\s*card\s*statement|card\s*statement|total\s*amount\s*due|carte\s*de\s*cr[ée]dit/i;
const BANKS = /\b(DBS|POSB|OCBC|UOB|Maybank|HSBC|Standard Chartered|Citibank|CIMB|Aspire|Airwallex|Wise|Revolut|Trust Bank|GXS|MariBank|ANEXT|Bank of China|ICBC|BNP Paribas|Crédit Agricole|Société Générale|La Banque Postale|Caisse d['’]Epargne|Crédit Mutuel|CIC|Qonto|Barclays|Lloyds|NatWest|Santander|JPMorgan|Chase|Bank of America|Wells Fargo)\b/;

export function currencyIn(text: string): string | null {
  const counts = CODES.map((c) => ({ c, n: (text.match(new RegExp(`(?<![A-Z])${c}(?![A-Z])`, 'g')) ?? []).length })).filter((x) => x.n).sort((a, b) => b.n - a.n);
  if (counts[0]) return counts[0].c;
  if (/S\$/.test(text)) return 'SGD';
  if (/US\$/.test(text)) return 'USD';
  if (/€/.test(text)) return 'EUR';
  if (/£/.test(text)) return 'GBP';
  return null;
}

function nameOf(text: string, near: string, fileName: string): string {
  const top = text.slice(0, 2500);
  const bank = BANKS.exec(top)?.[1] ?? /\b((?:[A-Z][\w&'’]+ ){1,2}Bank)\b/.exec(top)?.[1] ?? BANKS.exec(text)?.[1];
  const number = /(?:account|a\/c|acct|card|compte)\s*(?:[a-zà-ÿ]{4,}\s+)?(?:no|number|n[°o]|num)?\.?\s*:?\s*((?:[\dXx*][\dXx* -]{5,24})\d)/gi;
  // The one printed last before the list is the list's own.
  const digits = [...near.matchAll(number)].at(-1)?.[1]?.replace(/\D/g, '').slice(-4);
  if (bank) return `${bank}${digits?.length === 4 ? ` …${digits}` : ''}${CARD.test(text) ? ' card' : ''}`;
  // The file's own name without its month, so that next month's file joins the same list.
  const plain = fileName.replace(/\.[^.]+$/, '').replace(new RegExp(`\\b${MONTH}\\b`, 'gi'), ' ').replace(/\d{2,}/g, ' ').replace(/[_\s().-]+/g, ' ').trim();
  return (plain || fileName.replace(/\.[^.]+$/, '')).slice(0, 50);
}

/** Amounts as in/out texts, whatever the statement's own way of showing them. */
function sides(t: Tx, turned: boolean): { in: string; out: string } | null {
  const plain = (s: string | undefined) => { const v = s ? figure(s) : null; return v === null ? null : Money.of(v); };
  const put = (m: Money) => (m.isNegative() ? { in: '', out: m.abs().toString() } : { in: m.toString(), out: '' });
  const i = plain(t.amounts.in);
  const o = plain(t.amounts.out);
  if (i || o) {
    const net = (i?.abs() ?? Money.of('0')).minus(o?.abs() ?? Money.of('0'));
    return put(turned ? net.negated() : net);
  }
  const a = plain(t.amounts.amount);
  if (!a) return null;
  const marked = /(?<![A-Z])(CR|DR|C|D)$/i.exec(t.amounts.amount!.trim())?.[1]?.toUpperCase();
  if (marked) return put(marked.startsWith('C') ? a.abs() : a.abs().negated());
  return put(turned ? a.negated() : a);
}

function build(raw: Raw, dayFirst: boolean, end: string | null, card: boolean): { rows: string[][]; check?: BalanceCheckText; left: number } {
  const make = (turned: boolean) => {
    const rows: string[][] = [];
    let left = 0;
    for (const t of raw.rows) {
      const date = t.date ? toIso(t.date, dayFirst, end) : null;
      const s = sides(t, turned);
      if (!date || !s) { if (t.date || s) left++; continue; }
      rows.push([date, t.text.join(' ').replace(/\s+/g, ' ').trim(), '', s.in, s.out, t.amounts.balance ? figure(t.amounts.balance) ?? '' : '']);
    }
    return { rows, left, check: checkBalance({ columns: TX_COLUMNS, rows, opening: raw.opening, closing: raw.closing }, card ? 'card' : 'account') };
  };
  const straight = make(card && raw.rows.some((t) => t.amounts.amount));
  if (straight.check?.ok !== false) return straight;
  // The other way round, when that is what makes the balances follow.
  const turned = make(!(card && raw.rows.some((t) => t.amounts.amount)));
  return turned.check?.ok ? turned : straight;
}

/** Signs that a font prints without saying which they are come out of a PDF as characters of this range. */
const UNKNOWN = /[\uE000-\uF8FF]/g;

/** The accounts found in a PDF's text, or an empty list when it is not a statement. */
export function readStatement(pages: Piece[][], fileName: string): Account[] {
  const as = (sign: string) => read(pages.map((ps) => ps.map((p) => ({ ...p, s: p.s.replace(UNKNOWN, sign) }))), fileName);
  // Most often it is a minus sign. The balances say whether that was right.
  const minus = as('-');
  if (minus.every((a) => a.check?.ok) || !pages.some((ps) => ps.some((p) => p.s.search(UNKNOWN) >= 0))) return minus;
  const none = as('');
  const good = (l: Account[]) => l.filter((a) => a.check?.ok).length;
  return good(none) > good(minus) ? none : minus;
}

function read(pages: Piece[][], fileName: string): Account[] {
  const lines = withoutMargins(toLines(pages), pages.length);
  const text = lines.map(lineText).join('\n');
  const found = walk(lines, CARD.test(text)).filter((a) => a.rows.length);
  const printed = found.flatMap((a) => a.rows).flatMap((t) => (t.date ? [t.date] : []));
  const dayFirst = readsDayFirst(printed);
  const end = statementEnd(text, dayFirst);
  const card = CARD.test(text);
  const accounts = found.flatMap((raw): Account[] => {
    const { rows, check, left } = build(raw, dayFirst, end, card);
    if (!rows.length || rows.length < (rows.length + left) * 0.5) return [];
    // Not from the payments themselves: "USD 129.00 @ 1.34" is a purchase abroad, not the account's currency.
    const currency = currencyIn(raw.words) ?? currencyIn(raw.context) ?? currencyIn(raw.rows.slice(0, 5).flatMap((t) => Object.values(t.amounts)).join(' '));
    return [{ title: nameOf(text, raw.context, fileName), currency, check, left, grid: { name: 'Statement', rows: [[...TX_COLUMNS], ...rows] } }];
  });
  // Two accounts with the same name need something to tell them apart.
  const twice = new Set(accounts.map((a) => a.title).filter((t, i, all) => all.indexOf(t) !== i));
  for (const a of accounts) if (twice.has(a.title) && a.currency) a.title += ` ${a.currency}`;
  return accounts;
}
