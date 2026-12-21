import { unzipSync, strFromU8 } from 'fflate';

/**
 * A small, dependency-light .xlsx reader. It reads the values Excel saved last
 * time the file was open (Excel stores a cached result next to every formula),
 * plus the formula text itself, so the app can recognise rules such as
 * "COGS = distribution sales × 62%". Everything happens in the browser.
 */

export type CellValue = string | number | boolean | null | { error: string };

export interface Sheet {
  name: string;
  hidden: boolean;
  values: Map<string, CellValue>; // "B4" -> value
  formulas: Map<string, string>; // "G16" -> "-G4*Inputs!C61"
  maxRow: number;
  maxCol: number;
}

export interface Workbook {
  sheets: Sheet[];
}

export function getSheet(wb: Workbook, name: string): Sheet | undefined {
  return wb.sheets.find((s) => s.name === name);
}

function decodeXml(text: string): string {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

function attr(attrs: string, name: string): string | undefined {
  const match = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrs);
  return match ? decodeXml(match[1]!) : undefined;
}

/** Text of every <t> element, ignoring phonetic hints (<rPh>). */
function textRuns(xml: string): string {
  const clean = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  let out = '';
  for (const t of clean.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) out += decodeXml(t[1]!);
  return out;
}

export function colToNumber(col: string): number {
  let n = 0;
  for (const ch of col) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

export function numberToCol(n: number): string {
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

export function splitRef(ref: string): { col: string; row: number } {
  const m = /^([A-Z]+)(\d+)$/.exec(ref);
  if (!m) throw new Error(`Bad cell reference ${ref}`);
  return { col: m[1]!, row: Number(m[2]) };
}

function resolveTarget(target: string): string {
  const t = target.replace(/^\//, '');
  return t.startsWith('xl/') ? t : `xl/${t}`;
}

export function readXlsx(bytes: Uint8Array): Workbook {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new Error('This file is not a readable .xlsx workbook.');
  }
  const read = (path: string): string | undefined => (files[path] ? strFromU8(files[path]!) : undefined);

  const workbookXml = read('xl/workbook.xml');
  const relsXml = read('xl/_rels/workbook.xml.rels');
  if (!workbookXml || !relsXml) throw new Error('This file is not a readable .xlsx workbook.');

  const rels = new Map<string, string>();
  for (const r of relsXml.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
    const id = attr(r[1]!, 'Id');
    const target = attr(r[1]!, 'Target');
    if (id && target) rels.set(id, resolveTarget(target));
  }

  const shared: string[] = [];
  const sharedXml = read('xl/sharedStrings.xml');
  if (sharedXml) for (const si of sharedXml.matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(textRuns(si[1]!));

  const sheets: Sheet[] = [];
  for (const s of workbookXml.matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const name = attr(s[1]!, 'name') ?? '';
    const ridMatch = /\b[\w]+:id="([^"]+)"/.exec(s[1]!);
    const path = ridMatch ? rels.get(ridMatch[1]!) : undefined;
    const xml = path ? read(path) : undefined;
    const sheet: Sheet = {
      name,
      hidden: (attr(s[1]!, 'state') ?? 'visible') !== 'visible',
      values: new Map(),
      formulas: new Map(),
      maxRow: 0,
      maxCol: 0,
    };
    if (xml) parseSheet(xml, shared, sheet);
    sheets.push(sheet);
  }
  return { sheets };
}

function parseSheet(xml: string, shared: string[], sheet: Sheet): void {
  for (const c of xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const attrs = c[1]!;
    const inner = c[2] ?? '';
    const ref = attr(attrs, 'r');
    if (!ref) continue;
    const type = attr(attrs, 't') ?? 'n';
    const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
    const f = /<f(?:\s[^>]*)?>([\s\S]*?)<\/f>/.exec(inner)?.[1];
    let value: CellValue = null;
    switch (type) {
      case 's':
        value = v !== undefined ? shared[Number(v)] ?? '' : null;
        break;
      case 'str':
        value = v !== undefined ? decodeXml(v) : null;
        break;
      case 'inlineStr':
        value = textRuns(inner);
        break;
      case 'b':
        value = v === '1';
        break;
      case 'e':
        value = { error: v ? decodeXml(v) : '#ERROR' };
        break;
      default:
        // Numbers enter as floats here and become exact decimals at the money boundary.
        value = v !== undefined && v !== '' ? Number(v) : null;
    }
    if (value === null && f === undefined) continue;
    sheet.values.set(ref, value);
    if (f !== undefined) sheet.formulas.set(ref, decodeXml(f));
    const { col, row } = splitRef(ref);
    sheet.maxRow = Math.max(sheet.maxRow, row);
    sheet.maxCol = Math.max(sheet.maxCol, colToNumber(col));
  }
}
