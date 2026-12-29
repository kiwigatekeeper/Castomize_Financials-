import type { Bill, ColumnRole, Dataset, SavedLayout, TransactionsDataset } from '../domain/datasets';
import { importFinancialStatements, looksLikeFinancialStatements } from '../import/financial-statements';
import { importManagementPack, looksLikeManagementPack } from '../import/management-pack';
import {
  gridFromCsv, gridsFromWorkbook, guessCurrency, guessLayout, layoutSignature, mergeTransactions, readTable, readTransactions, type Grid,
} from '../import/any';
import { readXlsx } from '../import/xlsx';
import {
  CLAUDE_TYPES, ClaudeError, costText, MAX_IMAGE_BYTES, MAX_IMAGE_EDGE, MAX_PDF_BYTES, modelLabel, readWithClaude, TX_COLUMNS,
  type ClaudeResult,
} from '../import/claude';
import { CURRENCIES } from '../reporting/format';
import { usualLine } from '../reporting/bills';
import { claudeSettings } from '../store/claude-settings';
import { addLog } from '../store/db';
import { app, companyName, persist } from './app';
import { toast } from './dom';

/**
 * Every file dropped anywhere in the app comes through here. The two Castomize
 * workbooks are recognised and imported as before; any other Excel or CSV file
 * waits on the "Import a file" page until its layout is confirmed.
 */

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
  /** Set when Claude read the file (a PDF or a photo). */
  readBy?: { model: string; inputTokens: number; outputTokens: number; notes: string };
}

/** A PDF or photo waiting to be sent to Claude, being read, or that could not be read. */
export interface ClaudeJob {
  file: File;
  status: 'waiting' | 'reading' | 'failed';
  error?: string;
  startedAt?: number;
  written?: number;
  abort?: AbortController;
}

export const claudeQueue: ClaudeJob[] = [];

/** The bills and receipts found in one file, waiting to be checked. */
export interface BillDraft {
  fileName: string;
  bills: Bill[];
  /** The photo itself, to compare with. */
  picture: string | null;
  readBy: { model: string; inputTokens: number; outputTokens: number; notes: string };
}

export const billQueue: BillDraft[] = [];

/** Files waiting to be checked, first one on screen. */
export const queue: Pending[] = [];

const baseName = (file: string) => file.replace(/\.[^.]+$/, '');

/** Applies a fresh guess (for the whole file, or after the person picks a sheet or heading row). */
export function reguess(p: Pending, given: { sheet?: number; headerRow?: number } = {}): void {
  const g = guessLayout(p.grids, given);
  Object.assign(p, { sheet: g.sheet, headerRow: g.headerRow, kind: g.kind, roles: g.roles, dayFirst: g.dayFirst, labelCol: g.labelCol, periodCols: g.periodCols });
}

function basePending(fileName: string, grids: Grid[]): Pending {
  const p: Pending = {
    fileName, grids, sheet: 0, headerRow: 0, kind: 'transactions', roles: [], dayFirst: true, labelCol: 0, periodCols: [],
    name: baseName(fileName), target: 'new', remember: true, recognised: null, currency: 'SGD',
  };
  reguess(p);
  return p;
}

function makePending(fileName: string, grids: Grid[]): Pending {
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
        claudeQueue.push({ file, status: 'waiting' });
        waiting = true;
      } else if (ext === 'heic' || ext === 'heif') {
        toast(`${file.name}: this photo format can't be sent. On the phone, share or export it as a JPEG, then drop it again.`, 'error');
      } else if (ext === 'xls') {
        toast(`${file.name}: this is the old Excel format. Open it in Excel and save it as .xlsx or CSV, then drop it again.`, 'error');
      } else {
        toast(`${file.name}: Financials reads Excel (.xlsx), CSV, PDF and JPEG, PNG or WebP pictures.`, 'error');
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

// ---------- reading a PDF or a photo with Claude ----------

function base64Of(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(new Error('The file could not be opened.'));
    r.readAsDataURL(blob);
  });
}

/** Big phone photos are scaled down (the API would do it anyway) so the upload stays small and quick. */
async function prepareImage(file: File, mediaType: string): Promise<{ blob: Blob; mediaType: string }> {
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file); } catch { throw new ClaudeError('This picture could not be opened. Save it as a JPEG or PNG and try again.'); }
  const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.size <= MAX_IMAGE_BYTES) { bitmap.close(); return { blob: file, mediaType }; }
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
  if (!blob) throw new ClaudeError('This picture could not be prepared for sending.');
  return { blob, mediaType: 'image/jpeg' };
}

/** Turns Claude's table into a file to check, with the columns already set. */
function pendingFromClaude(fileName: string, model: string, res: ClaudeResult): Pending {
  const { read } = res;
  const p = basePending(fileName, [read.grid]);
  const head = read.grid.rows[0]!.map(String);
  if (read.kind === 'sale') p.document = true;
  if ((read.kind === 'transactions' || read.kind === 'sale') && head.join('|') === TX_COLUMNS.join('|')) {
    Object.assign(p, { kind: 'transactions', headerRow: 0, roles: ['date', 'description', 'category', 'in', 'out', 'balance'], dayFirst: true });
  } else if (read.kind === 'table') {
    Object.assign(p, { kind: 'table', headerRow: 0, labelCol: 0, periodCols: head.slice(1).map((_, i) => i + 1) });
  }
  p.currency = read.currency && CURRENCIES[read.currency] ? read.currency : guessCurrency(read.grid);
  p.name = read.title || baseName(fileName);
  p.remember = false;
  const same = app.state.datasets.find((d) => d.kind === 'transactions' && !d.document && !p.document && d.name.toLowerCase() === p.name.toLowerCase());
  if (p.kind === 'transactions' && same) p.target = same.id;
  p.readBy = { model, inputTokens: res.inputTokens, outputTokens: res.outputTokens, notes: read.notes };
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
 * Sends one waiting file to Claude. When the answer is in, the file joins the
 * usual check queue. `changed` is called on every step so the page can follow.
 */
export async function sendToClaude(job: ClaudeJob, changed: () => void): Promise<void> {
  const { key, model } = claudeSettings();
  if (!key) return;
  const ext = job.file.name.split('.').pop()?.toLowerCase() ?? '';
  const abort = new AbortController();
  Object.assign(job, { status: 'reading', error: undefined, startedAt: Date.now(), written: 0, abort });
  changed();
  try {
    const declared = CLAUDE_TYPES[ext]!;
    const { blob, mediaType } = declared === 'application/pdf' ? { blob: job.file as Blob, mediaType: declared } : await prepareImage(job.file, declared);
    const res = await readWithClaude({
      key, model, signal: abort.signal,
      file: { name: job.file.name, mediaType, base64: await base64Of(blob), company: companyName() === 'Your company' ? undefined : companyName() },
      onProgress: (written) => { job.written = written; },
    });
    if (res.read.kind === 'bill') billQueue.push(draftFromClaude(job.file, model, res));
    else queue.push(pendingFromClaude(job.file.name, model, res));
    claudeQueue.splice(claudeQueue.indexOf(job), 1);
    const cost = costText(model, res.inputTokens, res.outputTokens);
    await addLog({ kind: 'import', summary: `${modelLabel(model)} read ${job.file.name}: ${res.inputTokens.toLocaleString('en')} tokens in, ${res.outputTokens.toLocaleString('en')} out${cost ? ` (${cost})` : ''}` });
    if (!location.hash.startsWith('#/imports')) toast(`Claude has read ${job.file.name}. Check it under Financials, Import a file.`);
  } catch (e) {
    job.status = 'failed';
    job.error = e instanceof ClaudeError ? e.message : `Something went wrong: ${(e as Error).message}`;
  } finally {
    job.abort = undefined;
    changed();
  }
}
