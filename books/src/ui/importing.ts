import type { ColumnRole, Dataset, SavedLayout, TransactionsDataset } from '../domain/datasets';
import { importFinancialStatements, looksLikeFinancialStatements } from '../import/financial-statements';
import { importManagementPack, looksLikeManagementPack } from '../import/management-pack';
import {
  gridFromCsv, gridsFromWorkbook, guessCurrency, guessLayout, layoutSignature, mergeTransactions, readTable, readTransactions, type Grid,
} from '../import/any';
import { readXlsx } from '../import/xlsx';
import { addLog } from '../store/db';
import { app, persist } from './app';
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
}

/** Files waiting to be checked, first one on screen. */
export const queue: Pending[] = [];

const baseName = (file: string) => file.replace(/\.[^.]+$/, '');

/** Applies a fresh guess (for the whole file, or after the person picks a sheet or heading row). */
export function reguess(p: Pending, given: { sheet?: number; headerRow?: number } = {}): void {
  const g = guessLayout(p.grids, given);
  Object.assign(p, { sheet: g.sheet, headerRow: g.headerRow, kind: g.kind, roles: g.roles, dayFirst: g.dayFirst, labelCol: g.labelCol, periodCols: g.periodCols });
}

function makePending(fileName: string, grids: Grid[]): Pending {
  const p: Pending = {
    fileName, grids, sheet: 0, headerRow: 0, kind: 'transactions', roles: [], dayFirst: true, labelCol: 0, periodCols: [],
    name: baseName(fileName), target: 'new', remember: true, recognised: null, currency: 'SGD',
  };
  reguess(p);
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
      } else if (ext === 'xls') {
        toast(`${file.name}: this is the old Excel format. Open it in Excel and save it as .xlsx or CSV, then drop it again.`, 'error');
      } else {
        toast(`${file.name}: only Excel (.xlsx) and CSV files can be read here for now.`, 'error');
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
      app.state.datasets.push({ kind: 'transactions', id, name: p.name, currency: p.currency, sources: [p.fileName], importedAt: now, rows });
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
