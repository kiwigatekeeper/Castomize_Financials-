import type { Bill, ColumnRole, Dataset, SavedLayout, TableDataset, TransactionsDataset } from '../domain/datasets';
import { importFinancialStatements, looksLikeFinancialStatements } from '../import/financial-statements';
import { importManagementPack, looksLikeManagementPack } from '../import/management-pack';
import {
  cellText, gridFromCsv, gridsFromWorkbook, guessCurrency, guessLayout, layoutSignature, mergeTransactions, parseAmount, readTable, readTransactions, type Grid,
} from '../import/any';
import { readXlsx } from '../import/xlsx';
import {
  CLAUDE_TYPES, ClaudeError, MAX_PDF_BYTES, TX_COLUMNS, usageText, type ClaudeResult,
} from '../import/claude';
import type { BalanceCheckText } from '../import/balance';
import { isOffice } from '../import/office';
import { readFile } from '../import/reading';
import { CURRENCIES } from '../reporting/format';
import { usualLine } from '../reporting/bills';
import { cell, makeTable, whole, yearEndOf, type PlaceTable } from '../reporting/place';
import { addLog } from '../store/db';
import { reader, readerLabel, readerName } from '../store/reader';
import { app, companyName, persist } from './app';
import { toast } from './dom';
import { readPdfHere } from './reading-here';

/**
 * Every file dropped anywhere in the app comes through here. The two Castomize
 * workbooks are recognised and imported as before; any other Excel or CSV file
 * waits on the "Import a file" page until its layout is confirmed.
 */

export interface ReadBy { model: string; inputTokens: number; outputTokens: number; notes: string; check?: ClaudeResult['read']['check'] }

export interface Pending {
  fileName: string;
  grids: Grid[];
  sheet: number;
  headerRow: number;
  kind: 'transactions' | 'table';
  roles: ColumnRole[];
  dayFirst: boolean;
  labelCol: number;
  periodCols: number[];
  name: string;
  /** "new", or the id of an imported list to add these lines to. */
  target: string;
  remember: boolean;
  recognised: SavedLayout | null;
  currency: string;
  /** One invoice the company issued: kept as a file, never put in the Monthly tracker. */
  document?: boolean;
  /** Set when an AI read the file (a PDF or a photo). */
  readBy?: ReadBy;
  /** Set when the site read a PDF by itself. `left`: dated lines without a clear amount. */
  readHere?: { file: File; kind: 'statement' | 'table' | 'invoice'; check?: BalanceCheckText; left: number };
}

/** Why the site could not read a file by itself. */
export type Unread = 'scan' | 'photo' | 'office' | 'locked' | 'wrong-password' | 'unclear' | 'report';

/** A document waiting to be sent to an AI (Gemma 4 or Claude), being read, or that could not be read. */
export interface ClaudeJob {
  file: File;
  why?: Unread;
  status: 'waiting' | 'reading' | 'failed';
  error?: string;
  /** The last try was cut by something that passes, such as a busy service. */
  passing?: boolean;
  startedAt?: number;
  written?: number;
  /** What is happening right now, when there is more to say than "reading". */
  stage?: string;
  abort?: AbortController;
}

export const claudeQueue: ClaudeJob[] = [];

/** The bills and receipts found in one file, waiting to be checked. */
export interface BillDraft {
  fileName: string;
  bills: Bill[];
  /** The photo itself, to compare with. */
  picture: string | null;
  readBy?: ReadBy;
  /** Set when the site filled in the form from a PDF's own text, or left it to be typed in. */
  readHere?: { file: File; typed?: boolean };
}

export const billQueue: BillDraft[] = [];

/** The statements and key figures of one document, waiting for a last look at where they go. */
export interface PlaceDraft {
  fileName: string;
  tables: PlaceTable[];
  company?: string;
  readBy?: ReadBy;
  file?: File;
  /** The site put it together from the text of a PDF. */
  here?: boolean;
}

export const placeQueue: PlaceDraft[] = [];

/** Files waiting to be checked, first one on screen. */
export const queue: Pending[] = [];

const baseName = (file: string) => file.replace(/\.[^.]+$/, '');

/** Applies a fresh guess (for the whole file, or after the person picks a sheet or heading row). */
export function reguess(p: Pending, given: { sheet?: number; headerRow?: number } = {}): void {
  const g = guessLayout(p.grids, given);
  Object.assign(p, { sheet: g.sheet, headerRow: g.headerRow, kind: g.kind, roles: g.roles, dayFirst: g.dayFirst, labelCol: g.labelCol, periodCols: g.periodCols });
}

export function basePending(fileName: string, grids: Grid[]): Pending {
  const p: Pending = {
    fileName, grids, sheet: 0, headerRow: 0, kind: 'transactions', roles: [], dayFirst: true, labelCol: 0, periodCols: [],
    name: baseName(fileName), target: 'new', remember: true, recognised: null, currency: 'SGD',
  };
  reguess(p);
  return p;
}

export function makePending(fileName: string, grids: Grid[]): Pending {
  const p = basePending(fileName, grids);
  p.currency = guessCurrency(grids[p.sheet] ?? grids[0]!);
  // A layout confirmed before, with the same headings, is used as it was.
  for (const layout of app.state.layouts) {
    const sheet = Math.max(0, grids.findIndex((g) => g.name === layout.sheet));
    const grid = grids[sheet] ?? grids[0];
    if (!grid || layoutSignature(grid, layout.headerRow) !== layout.signature) continue;
    Object.assign(p, {
      sheet, headerRow: layout.headerRow, kind: layout.kind, roles: [...layout.roles], dayFirst: layout.dayFirst,
      labelCol: layout.labelCol, periodCols: [...layout.periodCols], name: layout.name, recognised: layout,
    });
    const same = app.state.datasets.find((d) => d.kind === 'transactions' && d.name === layout.name);
    if (layout.kind === 'transactions' && same) p.target = same.id;
    break;
  }
  return p;
}

/** Reads the dropped files. Returns true when at least one now waits for a check. */
export async function takeFiles(files: FileList | File[]): Promise<boolean> {
  let waiting = false;
  for (const file of Array.from(files)) {
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    try {
      if (ext === 'xlsx' || ext === 'xlsm') {
        const wb = readXlsx(new Uint8Array(await file.arrayBuffer()));
        if (looksLikeFinancialStatements(wb)) {
          app.state.historical = importFinancialStatements(wb, file.name);
          await persist({ kind: 'import', summary: `Imported financial statements from ${file.name}` });
          toast(`Financial statements imported from ${file.name}`);
        } else if (looksLikeManagementPack(wb)) {
          // Keep the edited version in History before it is replaced.
          if (app.state.pack) await addLog({ kind: 'edit', summary: 'Assumptions before re-import (kept so you can restore them)', packSnapshot: app.state.pack });
          const pack = importManagementPack(wb, file.name);
          app.state.pack = pack;
          app.state.packImported = structuredClone(pack);
          await persist({ kind: 'import', summary: `Imported YTD, projections, monthly tracker and pipeline from ${file.name}` });
          toast(`Management pack imported from ${file.name}`);
        } else {
          const grids = gridsFromWorkbook(wb);
          if (!grids.length) throw new Error('this workbook has no visible sheet with data.');
          queue.push(makePending(file.name, grids));
          waiting = true;
        }
      } else if (ext === 'csv' || ext === 'txt' || ext === 'tsv') {
        queue.push(makePending(file.name, [gridFromCsv(await file.text(), baseName(file.name))]));
        waiting = true;
      } else if (CLAUDE_TYPES[ext]) {
        const limit = ext === 'pdf' ? MAX_PDF_BYTES : 40 * 1024 * 1024;
        if (file.size > limit) throw new Error(`this file is ${Math.round(file.size / 1048576)} MB. Split it into smaller files (under ${Math.round(limit / 1048576)} MB) and drop them one at a time.`);
        if (ext === 'pdf') await readPdfHere(file); else claudeQueue.push({ file, status: 'waiting', why: 'photo' });
        waiting = true;
      } else if (isOffice(file.name)) {
        if (file.size > MAX_PDF_BYTES * 2) throw new Error('this file is very large. Save it as a PDF, or split it.');
        claudeQueue.push({ file, status: 'waiting', why: 'office' });
        waiting = true;
      } else if (ext === 'ppt' || ext === 'doc') {
        toast(`${file.name}: this is an old Office format. Open it and save it as .${ext}x or as a PDF, then drop it again.`, 'error');
      } else if (ext === 'heic' || ext === 'heif') {
        toast(`${file.name}: this photo format can't be sent. On the phone, share or export it as a JPEG, then drop it again.`, 'error');
      } else if (ext === 'xls') {
        toast(`${file.name}: this is the old Excel format. Open it in Excel and save it as .xlsx or CSV, then drop it again.`, 'error');
      } else {
        toast(`${file.name}: Financials reads Excel (.xlsx), CSV, PDF, PowerPoint, Word and JPEG, PNG or WebP pictures.`, 'error');
      }
    } catch (e) {
      toast(`${file.name}: ${(e as Error).message}`, 'error');
    }
  }
  return waiting;
}

const newId = () => `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Keeps the checked file. Returns the id of the imported file it went into. */
export async function commit(p: Pending): Promise<string> {
  const grid = p.grids[p.sheet]!;
  let summary: string;
  let id: string;
  const now = new Date().toISOString();
  if (p.kind === 'transactions') {
    const { rows } = readTransactions(grid, p.headerRow, p.roles, p.dayFirst);
    const existing = app.state.datasets.find((d): d is TransactionsDataset => d.id === p.target && d.kind === 'transactions');
    if (existing) {
      const merged = mergeTransactions(existing.rows, rows);
      existing.rows = merged.rows;
      existing.sources.push(p.fileName);
      existing.importedAt = now;
      id = existing.id;
      summary = `Added ${merged.added} lines from ${p.fileName} to “${existing.name}”${merged.duplicates ? ` (${merged.duplicates} already there, skipped)` : ''}`;
    } else {
      id = newId();
      app.state.datasets.push({ kind: 'transactions', id, name: p.name, currency: p.currency, sources: [p.fileName], importedAt: now, rows, ...(p.document ? { document: true } : {}) });
      summary = `Imported “${p.name}” from ${p.fileName}: ${rows.length} lines`;
    }
  } else {
    const { periods, lines } = readTable(grid, p.headerRow, p.labelCol, p.periodCols);
    id = newId();
    const ds: Dataset = { kind: 'table', id, name: p.name, currency: p.currency, sources: [p.fileName], importedAt: now, periods, lines };
    app.state.datasets.push(ds);
    summary = `Imported “${p.name}” from ${p.fileName}: ${lines.length} lines by ${periods.length} periods`;
  }
  if (p.remember) {
    const signature = layoutSignature(grid, p.headerRow);
    const layout: SavedLayout = {
      signature, kind: p.kind, name: p.name, sheet: grid.name, headerRow: p.headerRow, roles: [...p.roles], dayFirst: p.dayFirst,
      labelCol: p.labelCol, periodCols: [...p.periodCols], savedAt: now,
    };
    app.state.layouts = [...app.state.layouts.filter((l) => l.signature !== signature), layout];
  }
  await persist({ kind: 'import', summary });
  toast(summary);
  return id;
}

// ---------- where the figures of a table go ----------

/** "S$'000" or "in millions" above a table: what its amounts are multiplied by. */
export function timesIn(grid: Grid): number {
  const top = grid.rows.slice(0, 12).flat().map(cellText).join(' ');
  if (/['’]000\b|\bin thousands\b|\$\s?k\b/i.test(top)) return 1000;
  return /\bin millions\b|\$\s?(?:m|mn|million)\b/i.test(top) ? 1_000_000 : 1;
}

/** Looks at a table already kept as an imported file. */
export function placeDraftOf(ds: TableDataset, times = 1): PlaceDraft {
  return { fileName: ds.name, tables: [makeTable(structuredClone(ds), { yearEnd: yearEndOf(app.state.historical), times })] };
}

/** Whether a table looks like a statement or key figures, so it is worth asking where its figures go. */
export const worthPlacing = (t: PlaceTable) => t.about !== 'other' && whole(t) && t.periods.some((p) => p.covers.end !== null);

/** A statement or key figures read by an AI, with what it said each line is. */
function tableFromRead(fileName: string, { read }: ClaudeResult): PlaceTable {
  const f = read.figures;
  const [head = [], ...rows] = read.grid.rows;
  const periods = head.slice(1).map((label, i) => ({ key: `p${i}`, label: cellText(label) || `Column ${i + 1}`, months: f?.periods[i]?.months ?? null }));
  const { lines: kept } = readTable({ name: '', rows: [head, ...rows.map((r, i) => [`${i}`, ...r.slice(1)])] }, 0, 0, periods.map((_, i) => i + 1));
  const used = new Map(kept.map((l) => [Number(l.label), l]));
  const cells: Record<string, string | null> = {};
  const unseen: string[] = [];
  const ds: TableDataset = {
    kind: 'table', id: newId(), name: read.title || baseName(fileName), currency: read.currency && CURRENCIES[read.currency] ? read.currency : read.currency ?? 'SGD',
    sources: [fileName], importedAt: new Date().toISOString(), periods, ...(f ? { about: f.about } : {}),
    lines: rows.flatMap((r, i) => {
      if (!used.has(i)) return [];
      const id = `l${i + 1}`;
      periods.forEach((p, c) => { cells[cell(id, p.key)] = parseAmount(r[c + 1] ?? null, true); if (f?.unseen.includes(`${i}|${c}`)) unseen.push(cell(id, p.key)); });
      const what = f?.what[i];
      return [{ id, label: cellText(r[0]) || `Line ${i + 1}`, values: used.get(i)!.values, ...(what ? { what } : {}) }];
    }),
  };
  return makeTable(ds, { yearEnd: yearEndOf(app.state.historical), times: f?.times ?? timesIn(read.grid), periods: f?.periods, cells, unseen });
}

// ---------- reading a document with an AI ----------

/** Turns an AI's list of payments into a file to check, with the columns already set. */
function pendingFromClaude(fileName: string, model: string, res: ClaudeResult): Pending {
  const { read } = res;
  const p = basePending(fileName, [read.grid]);
  const head = read.grid.rows[0]!.map(String);
  if (read.kind === 'sale') p.document = true;
  if ((read.kind === 'transactions' || read.kind === 'sale') && head.join('|') === TX_COLUMNS.join('|')) {
    Object.assign(p, { kind: 'transactions', headerRow: 0, roles: ['date', 'description', 'category', 'in', 'out', 'balance'], dayFirst: true });
  }
  p.currency = read.currency && CURRENCIES[read.currency] ? read.currency : guessCurrency(read.grid);
  p.name = read.title || baseName(fileName);
  p.remember = false;
  const same = app.state.datasets.find((d) => d.kind === 'transactions' && !d.document && !p.document && d.name.toLowerCase() === p.name.toLowerCase() && d.currency === p.currency);
  if (p.kind === 'transactions' && same) p.target = same.id;
  p.readBy = { model, inputTokens: res.inputTokens, outputTokens: res.outputTokens, notes: read.notes, check: read.check };
  return p;
}

export const newBill = (from: Partial<Bill> = {}): Bill => ({
  id: `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
  type: 'receipt', supplier: '', date: '', due: null, number: '', what: '', currency: 'SGD', total: '', gst: null, source: null, addedAt: new Date().toISOString(), ...from,
});

function draftFromClaude(file: File, model: string, res: ClaudeResult): BillDraft {
  const { read } = res;
  return {
    fileName: file.name,
    picture: file.type.startsWith('image/') ? URL.createObjectURL(file) : null,
    bills: read.bills.map((b) => {
      const line = usualLine(b.supplier, app.state.bills);
      return newBill({ ...b, currency: read.currency ?? 'SGD', source: file.name, ...(line === undefined ? {} : { line }) });
    }),
    readBy: { model, inputTokens: res.inputTokens, outputTokens: res.outputTokens, notes: read.notes },
  };
}

/**
 * Sends one waiting file to the AI. When the answer is in, the file joins the
 * usual check queue. `changed` is called on every step so the page can follow.
 */
export async function sendToClaude(job: ClaudeJob, changed: () => void): Promise<void> {
  const by = reader();
  if (!by) return;
  const { model } = by;
  const abort = new AbortController();
  const again = job.passing === true;
  Object.assign(job, { status: 'reading', error: undefined, passing: undefined, startedAt: Date.now(), written: 0, stage: undefined, abort });
  changed();
  try {
    const results = await readFile({
      file: job.file, signal: abort.signal, again,
      company: companyName() === 'Your company' ? undefined : companyName(),
      onProgress: (written, stage) => { job.written = written; job.stage = stage; },
    });
    const tables = results.filter((r) => r.read.kind === 'table');
    for (const res of results) {
      if (res.read.kind === 'bill') billQueue.push(draftFromClaude(job.file, model, res));
      else if (res.read.kind !== 'table') queue.push(pendingFromClaude(job.file.name, model, res));
    }
    // The statements of one document are looked at together: a balance sheet needs the year of its income statement.
    if (tables.length) {
      placeQueue.push({
        fileName: job.file.name, file: job.file, tables: tables.map((r) => tableFromRead(job.file.name, r)), company: tables.map((r) => r.read.figures?.company).find(Boolean),
        readBy: {
          model, inputTokens: results.reduce((n, r) => n + r.inputTokens, 0), outputTokens: results.reduce((n, r) => n + r.outputTokens, 0),
          notes: [...new Set(tables.map((r) => r.read.notes).filter(Boolean))].join(' '),
        },
      });
    }
    claudeQueue.splice(claudeQueue.indexOf(job), 1);
    const usage = usageText(model, results.reduce((n, r) => n + r.inputTokens, 0), results.reduce((n, r) => n + r.outputTokens, 0));
    await addLog({ kind: 'import', summary: `${readerLabel(model)} read ${job.file.name}${usage ? `: ${usage}` : ''}` });
    if (!location.hash.startsWith('#/imports')) toast(`${readerName(model)} has read ${job.file.name}. Check it under Financials, Import a file.`);
  } catch (e) {
    job.status = 'failed';
    job.error = e instanceof ClaudeError ? e.message : `Something went wrong: ${(e as Error).message}`;
    job.passing = e instanceof ClaudeError && e.passing;
  } finally {
    job.abort = undefined;
    changed();
  }
}
