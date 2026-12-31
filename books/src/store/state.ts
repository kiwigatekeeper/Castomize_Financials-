import type { Account } from '../domain/accounts';
import { STARTER_CHART } from '../domain/accounts';
import type { Bill, Dataset, HistoricalSet, ManagementPack, SavedLayout } from '../domain/datasets';
import type { Journal } from '../domain/journal';
import type { NegativeStyle } from '../reporting/format';

/** What is saved, and the backup file: the same wherever the figures are kept (see db.ts and db.claude.ts). */

export interface Settings {
  negativeStyle: NegativeStyle;
  tableDecimals: 0 | 2;
  lockDate: string | null;
}

/** A statement someone built themselves: chosen figures shown side by side. */
export interface CustomView {
  id: string;
  name: string;
  metricIds: string[];
  /** Amounts that add up over time shown as an average per month, so periods of different lengths compare. */
  perMonth: boolean;
  showMonths: boolean;
  showProjection: boolean;
}

export interface SavedState {
  formatVersion: 1;
  settings: Settings;
  historical: HistoricalSet | null;
  pack: ManagementPack | null; // the working copy you edit
  packImported: ManagementPack | null; // exactly as imported, for "reset" and comparison
  chart: Account[];
  openingMapping: Record<string, string>; // balance-sheet line id -> account code
  customViews: CustomView[];
  /** Files brought in through "Import a file". */
  datasets: Dataset[];
  /** Suppliers' bills and receipts. */
  bills: Bill[];
  /** Layouts confirmed once and recognised next time. */
  layouts: SavedLayout[];
}

export interface LogEntry {
  id?: number;
  at: string;
  kind: 'import' | 'edit' | 'post' | 'reverse' | 'restore' | 'reset' | 'settings';
  summary: string;
  /** For assumption edits: the pack as saved, so any version can be restored. */
  packSnapshot?: ManagementPack;
  /** For edits to the financial statements: the statements as they were just before the change, for Undo. */
  historicalSnapshot?: HistoricalSet;
  /** For figures put in from a document: everything it touched as it was before, and the imported files it added. */
  undo?: { historical: HistoricalSet | null; pack: ManagementPack | null; packImported: ManagementPack | null; added: string[] };
}

export const emptyState = (): SavedState => ({
  formatVersion: 1,
  settings: { negativeStyle: 'parens', tableDecimals: 0, lockDate: null },
  historical: null,
  pack: null,
  packImported: null,
  chart: STARTER_CHART,
  openingMapping: {},
  customViews: [],
  datasets: [],
  bills: [],
  layouts: [],
});

/** What was saved by an older version, completed with whatever it did not have yet. */
export function complete(saved: SavedState | null | undefined): SavedState {
  const empty = emptyState();
  return saved ? { ...empty, ...saved, settings: { ...empty.settings, ...saved.settings } } : empty;
}

// ---------- Backup ----------

export interface Backup {
  format: 'books-backup';
  formatVersion: 1;
  exportedAt: string;
  state: SavedState;
  journals: Journal[];
  log: LogEntry[];
}

export function isBackup(value: unknown): value is Backup {
  const v = value as Backup;
  return Boolean(v && v.format === 'books-backup' && v.formatVersion === 1 && v.state && Array.isArray(v.journals));
}
