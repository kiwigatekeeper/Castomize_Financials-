import { Money } from '../domain/money';
import { numberToCol, type CellValue, type Sheet } from './xlsx';

/**
 * Helpers that find things by their LABEL rather than a fixed cell address,
 * so inserting a row in Excel does not break the import.
 */

export const norm = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[\u2013\u2014\u2212]/g, '-')
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

export function cell(sheet: Sheet, col: string, row: number): CellValue {
  return sheet.values.get(`${col}${row}`) ?? null;
}

export function text(v: CellValue): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') return '';
  return String(v).trim();
}

export function textAt(sheet: Sheet, col: string, row: number): string {
  return text(cell(sheet, col, row));
}

/** First row (from `from`) whose label in `col` matches. `startsWith` allows longer labels. */
export function findRow(
  sheet: Sheet,
  col: string,
  label: string,
  opts: { from?: number; to?: number; startsWith?: boolean } = {},
): number | null {
  const want = norm(label);
  const to = opts.to ?? sheet.maxRow;
  for (let r = opts.from ?? 1; r <= to; r++) {
    const have = norm(textAt(sheet, col, r));
    if (!have) continue;
    if (have === want || (opts.startsWith && have.startsWith(want))) return r;
  }
  return null;
}

/** A spreadsheet cell as money text, or null for blanks, dashes, "n.a." and errors. */
export function amountAt(sheet: Sheet, col: string, row: number): string | null {
  const v = cell(sheet, col, row);
  if (typeof v === 'number') return Money.fromSpreadsheet(v).toString();
  if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim())) return Money.of(v.trim()).round().toString();
  return null;
}

/** A plain quantity (units, months, counts) kept as decimal text. */
export function quantityAt(sheet: Sheet, col: string, row: number): string | null {
  const v = cell(sheet, col, row);
  if (typeof v === 'number' && Number.isFinite(v)) return String(Number(v.toPrecision(15)));
  if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim())) return v.trim();
  return null;
}

/** A rate such as 0.62 kept exactly as decimal text. */
export function rateAt(sheet: Sheet, col: string, row: number): string | null {
  return quantityAt(sheet, col, row);
}

/** Excel stores dates as day counts from 30 Dec 1899. */
export function excelDateToIso(serial: number): string {
  const ms = Math.round(serial) * 86_400_000 + Date.UTC(1899, 11, 30);
  return new Date(ms).toISOString().slice(0, 10);
}

export function dateAt(sheet: Sheet, col: string, row: number): string | null {
  const v = cell(sheet, col, row);
  return typeof v === 'number' ? excelDateToIso(v) : null;
}

export function cols(from: number, to: number): string[] {
  const out: string[] = [];
  for (let c = from; c <= to; c++) out.push(numberToCol(c));
  return out;
}

export function slug(s: string): string {
  return norm(s)
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Turns duplicate ids into id, id-2, id-3 … */
export function uniqueIds<T extends { id: string }>(items: T[]): T[] {
  const seen = new Map<string, number>();
  return items.map((it) => {
    const n = (seen.get(it.id) ?? 0) + 1;
    seen.set(it.id, n);
    return n === 1 ? it : { ...it, id: `${it.id}-${n}` };
  });
}
