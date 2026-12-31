import type { ColumnRole, ImportedLine, ImportedPeriod, ImportedTransaction } from '../domain/datasets';
import { isDecimalText, Money } from '../domain/money';
import { parseCsv } from './csv';
import { excelDateToIso, norm, slug } from './grid';
import type { Workbook } from './xlsx';

/**
 * Reading files the app has never seen: bank statements, other P&Ls, budgets,
 * lists. It looks at the cells, guesses what the table is and what each column
 * holds, and the person confirms or corrects the guess before anything is kept.
 */

export type Raw = string | number | boolean | null;

/** One sheet (or one CSV file) as rows of cells. */
export interface Grid { name: string; rows: Raw[][] }

export function gridsFromWorkbook(wb: Workbook): Grid[] {
  return wb.sheets.filter((s) => !s.hidden && s.maxRow > 0).map((s) => {
    const rows: Raw[][] = [];
    for (let r = 1; r <= s.maxRow; r++) {
      const row: Raw[] = [];
      for (let c = 1; c <= s.maxCol; c++) {
        const v = s.values.get(`${colName(c)}${r}`) ?? null;
        row.push(v !== null && typeof v === 'object' ? null : v);
      }
      rows.push(row);
    }
    return { name: s.name, rows };
  });
}

export function gridFromCsv(text: string, name: string): Grid {
  return { name, rows: parseCsv(text) };
}

function colName(n: number): string {
  let s = '';
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

export const cellText = (v: Raw | undefined): string => (v === null || v === undefined ? '' : String(v).trim());
const width = (g: Grid) => Math.max(0, ...g.rows.map((r) => r.length));

// ---------- dates ----------

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const monthIndex = (s: string): number => {
  const i = MONTHS.indexOf(s.slice(0, 3).toLowerCase());
  return i === -1 ? -1 : i + 1;
};

function isoDate(y: number, m: number, d: number): string | null {
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1990 || y > 2100) return null;
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCMonth() !== m - 1) return null; // 31 February and the like
  return t.toISOString().slice(0, 10);
}

/**
 * A date written any common way: 2026-10-01, 01/10/2026 (day first unless told
 * otherwise), 1 Oct 2026, 01-Oct-26, Oct 1, 2026, or an Excel date number.
 */
export function parseDate(v: Raw, dayFirst = true, excelNumbers = true): string | null {
  if (typeof v === 'number') return excelNumbers && v >= 20000 && v <= 80000 ? excelDateToIso(v) : null;
  const s = cellText(v);
  if (!s) return null;
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:$|[T\s])/.exec(s);
  if (m) return isoDate(+m[1]!, +m[2]!, +m[3]!);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})(?:$|\s)/.exec(s);
  if (m) {
    const a = +m[1]!, b = +m[2]!, y = +m[3]!;
    return dayFirst ? isoDate(y, b, a) ?? isoDate(y, a, b) : isoDate(y, a, b) ?? isoDate(y, b, a);
  }
  m = /^(\d{1,2})[\s\-/]+([A-Za-z]{3,9})\.?[\s\-/,]+(\d{2}|\d{4})(?:$|\s)/.exec(s);
  if (m && monthIndex(m[2]!) > 0) return isoDate(+m[3]!, monthIndex(m[2]!), +m[1]!);
  m = /^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})(?:$|\s)/.exec(s);
  if (m && monthIndex(m[1]!) > 0) return isoDate(+m[3]!, monthIndex(m[1]!), +m[2]!);
  return null;
}

// ---------- amounts ----------

/**
 * An amount written any common way: 1,234.56 · (1,234.56) · -1234.56 · 1.234,56 ·
 * S$ 1,234.56 · 1,234.56 DR. Brackets, a minus sign or DR make it negative.
 * Returns a decimal text rounded to the cent, or null when the cell is not an
 * amount. `exact` keeps every decimal, for amounts printed in thousands or millions.
 */
export function parseAmount(v: Raw, exact = false): string | null {
  if (typeof v === 'number') return Number.isFinite(v) ? Money.fromSpreadsheet(v).toString() : null;
  let s = cellText(v);
  if (!s || /^[-–—]$/.test(s)) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1); }
  if (/\bDR\b\.?$/i.test(s)) { negative = true; s = s.replace(/\bDR\b\.?$/i, ''); }
  s = s.replace(/\bCR\b\.?$/i, '');
  if (/^\s*[-−]/.test(s) || /[-−]\s*$/.test(s)) negative = true;
  if (/[a-z]{4,}/i.test(s)) return null; // words, not a figure
  s = s.replace(/[^\d.,]/g, '');
  if (!/\d/.test(s)) return null;
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  if (lastDot !== -1 && lastComma !== -1) {
    s = lastComma > lastDot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (lastComma !== -1) {
    // "1,234" or "1,234,567" are thousands; "12,50" is a decimal comma.
    s = /^\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s.split(',').length === 2 ? s.replace(',', '.') : s.replace(/,/g, '');
  } else if (s.split('.').length > 2) {
    s = s.replace(/\./g, ''); // 1.234.567
  }
  if (!isDecimalText(s)) return null;
  const m = negative ? Money.of(s).negated() : Money.of(s);
  return exact ? m.amount.toString() : m.round().toString();
}

// ---------- periods (for tables) ----------

/** A heading that names a period: 2025, FY24, FY2025A, Q3 2026, Oct 2026, 2026-10, an Excel date. */
export function isPeriodLabel(v: Raw): boolean {
  if (typeof v === 'number') return (v >= 1990 && v <= 2100) || (v >= 20000 && v <= 80000);
  // "FY2025 S$'000" names the period and the unit of its figures.
  const s = cellText(v).replace(/\s+(?:S\$|US\$|A\$|\$|€|£|RM|SGD|USD|EUR)(?:\s?['’]?000|\s?k|\s?m)?$/i, '');
  return /^(FY\s?)?'?(19|20)?\d{2}[A-Z]?$/i.test(s)
    || /^(H[12]|Q[1-4])[\s-]*(FY)?'?\d{2,4}$/i.test(s)
    || /^(FY)?\d{2,4}\s*(H[12]|Q[1-4])$/i.test(s)
    || /^[A-Za-z]{3,9}[\s\-']*\d{2,4}$/.test(s) && monthIndex(s) > 0
    || /^\d{4}[-/]\d{1,2}$/.test(s)
    || parseDate(s) !== null;
}

/** How many months a period heading covers, when it can tell: a year 12, a quarter 3, a half 6, a month 1. */
export function periodMonths(label: string): number | null {
  const s = label.trim();
  if (/^(FY\s?)?'?(19|20)?\d{2}[A-Z]?$/i.test(s) || /^(19|20)\d{2}$/.test(s)) return 12;
  if (/Q[1-4]/i.test(s)) return 3;
  if (/H[12]/i.test(s)) return 6;
  if (monthIndex(s) > 0 || /^\d{4}[-/]\d{1,2}$/.test(s) || parseDate(s)) return 1;
  return null;
}

/** A period heading as people read it: Excel date numbers become "Oct 2026". */
export function periodText(v: Raw): string {
  if (typeof v === 'number' && v >= 20000 && v <= 80000) {
    const iso = excelDateToIso(v);
    return `${MONTHS[Number(iso.slice(5, 7)) - 1]!.replace(/^./, (c) => c.toUpperCase())} ${iso.slice(0, 4)}`;
  }
  return cellText(v);
}

// ---------- guessing the layout ----------

export interface Guess {
  sheet: number;
  headerRow: number;
  kind: 'transactions' | 'table';
  roles: ColumnRole[];
  dayFirst: boolean;
  labelCol: number;
  periodCols: number[];
}

const filled = (row: Raw[] | undefined) => (row ?? []).filter((c) => cellText(c) !== '').length;

/**
 * Whether the numbers of a row can be Excel dates in a heading: months or years
 * one after the other. Amounts such as 40000 and 25000 look like dates one by one.
 */
function datesAcross(row: Raw[]): boolean {
  const ns = row.filter((c): c is number => typeof c === 'number' && c > 2100);
  if (!ns.every((n) => Number.isInteger(n) && n >= 36526 && n <= 55153)) return false;
  if (ns.length === 1) { const next = excelDateToIso(ns[0]! + 1); return next.endsWith('-01') || excelDateToIso(ns[0]!).endsWith('-01'); }
  const steps = ns.slice(1).map((n, i) => n - ns[i]!);
  return steps.every((s) => Math.sign(s) === Math.sign(steps[0]!) && Math.abs(s) >= 27 && Math.abs(s) <= 1100);
}

/**
 * The heading row: a row of labels followed by the longest run of data rows of
 * about the same width. Lines above the table (account name, statement date)
 * and section titles inside it are stepped over.
 */
export function findHeaderRow(g: Grid): number {
  const limit = Math.min(g.rows.length, 40);
  let best = 0;
  let bestScore = 0;
  for (let r = 0; r < limit; r++) {
    const row = g.rows[r] ?? [];
    const n = filled(row);
    if (n < 2) continue;
    const dates = datesAcross(row);
    const labels = row.filter((c) => cellText(c) && ((typeof c === 'string' && !/^[-–—]+$/.test(c.trim()) && parseAmount(c) === null && parseDate(c) === null) || (isPeriodLabel(c) && (typeof c !== 'number' || c <= 2100 || dates)))).length;
    if (labels < Math.max(2, n * 0.6)) continue;
    let run = 0;
    let misses = 0;
    for (const next of g.rows.slice(r + 1)) {
      const isData = filled(next) >= Math.max(2, Math.ceil(n * 0.5)) && next.some((c) => parseAmount(c) !== null || parseDate(c) !== null);
      if (isData) { run++; misses = 0; } else if (++misses > 2) break;
    }
    const score = run * Math.min(n, 8);
    if (score > bestScore) { best = r; bestScore = score; }
  }
  return best;
}

const has = (header: string, re: RegExp) => re.test(norm(header));

/**
 * Guesses the whole layout. The sheet or the heading row can be given when the
 * person has picked them; everything else is guessed from there.
 */
export function guessLayout(grids: Grid[], given: { sheet?: number; headerRow?: number } = {}): Guess {
  // The sheet with the most rows of data.
  const sheet = given.sheet ?? grids.map((g, i) => ({ i, n: g.rows.filter((r) => filled(r) >= 2).length })).sort((a, b) => b.n - a.n)[0]?.i ?? 0;
  const g = grids[sheet] ?? { name: '', rows: [] };
  const headerRow = given.headerRow ?? findHeaderRow(g);
  const head = g.rows[headerRow] ?? [];
  const data = g.rows.slice(headerRow + 1).filter((r) => filled(r) >= 2);
  const cols = width(g);
  const share = (c: number, test: (v: Raw) => boolean) => {
    const present = data.filter((r) => cellText(r[c]) !== '');
    return present.length ? present.filter((r) => test(r[c] ?? null)).length / present.length : 0;
  };
  const headers = Array.from({ length: cols }, (_, c) => cellText(head[c]));
  const dateHint = headers.map((x) => has(x, /date|posted|posting|value dt|txn dt|transaction dt/));
  const dateShare = headers.map((_, c) => share(c, (v) => parseDate(v, true, dateHint[c]!) !== null));
  const numShare = headers.map((_, c) => share(c, (v) => parseAmount(v) !== null && !(dateHint[c] && parseDate(v) !== null)));
  const textLen = headers.map((_, c) => data.reduce((t, r) => t + (typeof r[c] === 'string' && parseAmount(r[c] ?? null) === null ? cellText(r[c]).length : 0), 0) / Math.max(1, data.length));

  const dateCol = headers.map((_, c) => c).filter((c) => dateShare[c]! >= 0.6).sort((a, b) => Number(dateHint[b]) - Number(dateHint[a]) || dateShare[b]! - dateShare[a]!)[0];
  const numeric = headers.map((_, c) => c).filter((c) => c !== dateCol && numShare[c]! >= 0.5);

  // The table reading is always worked out, so the person can switch to it.
  const labelCol = headers.map((_, c) => c).find((c) => textLen[c]! > 0 && numShare[c]! < 0.5) ?? 0;
  const periodCols = headers.map((_, c) => c).filter((c) => c !== labelCol && (isPeriodLabel(head[c] ?? null) || numShare[c]! >= 0.5) && share(c, (v) => parseAmount(v) !== null) > 0);

  if (dateCol !== undefined && numeric.length) {
    const roles: ColumnRole[] = headers.map(() => 'ignore');
    roles[dateCol] = 'date';
    const find = (re: RegExp, among: number[]) => among.find((c) => roles[c] === 'ignore' && has(headers[c]!, re));
    const balance = find(/balance|solde|running/, numeric);
    if (balance !== undefined) roles[balance] = 'balance';
    const inCol = find(/credit|deposit|money in|paid in|^in$|receipt|inflow|incoming/, numeric);
    const outCol = find(/debit|withdraw|money out|paid out|^out$|payment|outflow|outgoing/, numeric);
    if (inCol !== undefined && outCol !== undefined) { roles[inCol] = 'in'; roles[outCol] = 'out'; }
    else {
      const amount = find(/amount|amt|value|montant|sum|total|sgd|usd|eur/, numeric) ?? numeric.find((c) => roles[c] === 'ignore');
      if (amount !== undefined) roles[amount] = 'amount';
      const sign = headers.map((_, c) => c).find((c) => roles[c] === 'ignore' && share(c, (v) => /^(dr|cr|debit|credit|d|c)$/i.test(cellText(v))) >= 0.8);
      if (sign !== undefined) roles[sign] = 'sign';
    }
    const texts = headers.map((_, c) => c).filter((c) => roles[c] === 'ignore' && textLen[c]! > 0);
    const category = texts.find((c) => has(headers[c]!, /categor|type|class|account/));
    if (category !== undefined) roles[category] = 'category';
    // The description: a clear heading wins, then the column with the longest texts.
    const hint = (c: number) => (has(headers[c]!, /desc|detail|narrat|particular|memo|payee|merchant|libell|purpose/) ? 3 : has(headers[c]!, /ref|transaction|remark|info/) ? 1 : 0);
    const description = texts.filter((c) => roles[c] === 'ignore').sort((a, b) => (hint(b) + textLen[b]! / 10) - (hint(a) + textLen[a]! / 10))[0];
    if (description !== undefined) roles[description] = 'description';
    // Day first unless a date shows the month must come first (e.g. 10/25/2026).
    const firstNumbers = data.map((r) => /^(\d{1,2})[-/.](\d{1,2})[-/.]/.exec(cellText(r[dateCol])))
      .filter((m): m is RegExpExecArray => m !== null);
    const dayFirst = !firstNumbers.some((m) => +m[2]! > 12) || firstNumbers.some((m) => +m[1]! > 12);
    return { sheet, headerRow, kind: 'transactions', roles, dayFirst, labelCol, periodCols };
  }

  // Otherwise a table: a column of labels and columns of figures by period.
  const roles: ColumnRole[] = headers.map(() => 'ignore');
  if (dateCol !== undefined) roles[dateCol] = 'date';
  return { sheet, headerRow, kind: 'table', roles, dayFirst: true, labelCol, periodCols };
}

/** The file's headings, to recognise the same layout next time. */
export function layoutSignature(g: Grid, headerRow: number): string {
  return (g.rows[headerRow] ?? []).map((c) => norm(cellText(c))).join('|');
}

// ---------- reading with a confirmed layout ----------

export function readTransactions(g: Grid, headerRow: number, roles: ColumnRole[], dayFirst: boolean): { rows: ImportedTransaction[]; skipped: number } {
  const col = (role: ColumnRole) => roles.indexOf(role);
  const [d, desc, amt, inC, outC, bal, cat, sign] = (['date', 'description', 'amount', 'in', 'out', 'balance', 'category', 'sign'] as const).map(col);
  const rows: ImportedTransaction[] = [];
  let skipped = 0;
  for (const r of g.rows.slice(headerRow + 1)) {
    if (filled(r) === 0) continue;
    const date = d! >= 0 ? parseDate(r[d!] ?? null, dayFirst, true) : null;
    let amount: string | null = null;
    if (amt! >= 0) {
      amount = parseAmount(r[amt!] ?? null);
      if (amount && sign! >= 0) {
        const marker = cellText(r[sign!]).toLowerCase();
        const abs = Money.of(amount).abs();
        amount = (/^(dr|debit|d)$/.test(marker) ? abs.negated() : /^(cr|credit|c)$/.test(marker) ? abs : Money.of(amount)).toString();
      }
    } else if (inC! >= 0 || outC! >= 0) {
      const i = inC! >= 0 ? parseAmount(r[inC!] ?? null) : null;
      const o = outC! >= 0 ? parseAmount(r[outC!] ?? null) : null;
      if (i || o) amount = Money.of(i ?? '0').abs().minus(Money.of(o ?? '0').abs()).toString();
    }
    if (!date || amount === null) { skipped++; continue; }
    rows.push({
      date,
      description: desc! >= 0 ? cellText(r[desc!]) : '',
      amount,
      balance: bal! >= 0 ? parseAmount(r[bal!] ?? null) : null,
      category: cat! >= 0 ? cellText(r[cat!]) || null : null,
    });
  }
  // Banks often list the newest first: put everything in date order, keeping same-day order.
  if (rows.length > 1 && rows[0]!.date > rows.at(-1)!.date) rows.reverse();
  const ordered = rows.map((row, i) => ({ row, i })).sort((a, b) => a.row.date.localeCompare(b.row.date) || a.i - b.i).map((x) => x.row);
  return { rows: ordered, skipped };
}

export function readTable(g: Grid, headerRow: number, labelCol: number, periodCols: number[]): { periods: ImportedPeriod[]; lines: ImportedLine[]; skipped: number } {
  const head = g.rows[headerRow] ?? [];
  const periods = periodCols.map((c, i) => {
    const label = periodText(head[c] ?? null) || `Column ${i + 1}`;
    return { key: `p${i}`, label, months: periodMonths(label) };
  });
  const lines: ImportedLine[] = [];
  const used = new Map<string, number>();
  let skipped = 0;
  let under = '';
  for (const r of g.rows.slice(headerRow + 1)) {
    const label = cellText(r[labelCol]);
    if (!label) continue;
    const values: Record<string, string | null> = {};
    let any = false;
    periodCols.forEach((c, i) => { const v = parseAmount(r[c] ?? null); values[`p${i}`] = v; if (v !== null) any = true; });
    // A title without figures ("Current liabilities") says what the lines below it are.
    if (!any) { skipped++; under = label.slice(0, 60); continue; }
    const base = slug(label) || 'line';
    const n = (used.get(base) ?? 0) + 1;
    used.set(base, n);
    lines.push({ id: n === 1 ? base : `${base}-${n}`, label, values, ...(under ? { under } : {}) });
  }
  return { periods, lines, skipped };
}

/** Adds new rows to an existing list, skipping any already there (same date, amount and description). */
export function mergeTransactions(existing: ImportedTransaction[], incoming: ImportedTransaction[]): { rows: ImportedTransaction[]; added: number; duplicates: number } {
  const key = (t: ImportedTransaction) => `${t.date}|${Money.of(t.amount).toString()}|${norm(t.description)}`;
  const seen = new Map<string, number>();
  for (const t of existing) seen.set(key(t), (seen.get(key(t)) ?? 0) + 1);
  const added: ImportedTransaction[] = [];
  let duplicates = 0;
  for (const t of incoming) {
    const k = key(t);
    const left = seen.get(k) ?? 0;
    if (left > 0) { seen.set(k, left - 1); duplicates++; } else added.push(t);
  }
  const rows = [...existing, ...added].map((row, i) => ({ row, i })).sort((a, b) => a.row.date.localeCompare(b.row.date) || a.i - b.i).map((x) => x.row);
  return { rows, added: added.length, duplicates };
}

/** The currency a file seems to be in: a symbol or code in its cells, or decimal commas (euro-style). Default SGD. */
export function guessCurrency(g: Grid): string {
  const text = g.rows.slice(0, 80).flat().map(cellText).join(' ');
  if (/€|\bEUR\b/.test(text)) return 'EUR';
  if (/£|\bGBP\b/.test(text)) return 'GBP';
  if (/US\$|\bUSD\b/.test(text)) return 'USD';
  if (/A\$|\bAUD\b/.test(text)) return 'AUD';
  if (/\bRM\s?\d|\bMYR\b/.test(text)) return 'MYR';
  if (/S\$|\bSGD\b/.test(text)) return 'SGD';
  const amounts = g.rows.slice(0, 80).flat().map(cellText).filter((t) => /^-?[\d .]*\d,\d{2}$/.test(t));
  return amounts.length >= 3 ? 'EUR' : 'SGD';
}
