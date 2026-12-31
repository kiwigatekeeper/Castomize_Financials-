import type { About, What } from './figures';
import type { BalanceRole } from './opening-balances';

/**
 * The two kinds of data the app imports today:
 * 1. HistoricalSet: annual financial statements (as filed, and restated where needed).
 * 2. ManagementPack: this year's year-to-date figures, next-quarter projection,
 *    monthly tracker, KPIs and sales pipeline.
 * Amounts are decimal text in S$. Income is positive, costs are negative,
 * exactly like the source spreadsheets.
 */

// ---------- Historical financial statements ----------

export interface HistPeriod {
  id: string; // e.g. "fy24a-restated"
  label: string; // "FY24A"
  basis: string; // "Restated", "As reported", "Reported", "15M · Reported"
  months: number | null;
  endDate: string | null; // YYYY-MM-DD
}

export type PeriodValues = Record<string, string | null>; // period id -> amount

export interface HistDetailLine {
  id: string;
  label: string;
  category: string;
  values: PeriodValues;
  flag?: string;
}

export interface HistLine {
  id: string;
  label: string;
  values: PeriodValues;
  flag?: string;
  role?: BalanceRole; // balance sheet only
  group?: 'current' | 'non-current'; // balance sheet only
  section?: 'operating' | 'investing' | 'financing' | 'exchange'; // cash flow only; "exchange" is the effect of exchange rates on cash
}

export interface HistFlag {
  code: string;
  title: string;
  what: string;
  amount: string | null;
  source: string;
}

export interface HistoricalSet {
  kind: 'historical';
  sourceName: string;
  importedAt: string;
  company: string;
  currency: string;
  periods: HistPeriod[];
  detail: HistDetailLine[];
  filedPbt: PeriodValues;
  incomeStatementStated: Record<string, PeriodValues>; // slug(label) -> values
  balanceSheet: { lines: HistLine[]; stated: Record<string, PeriodValues> };
  cashFlow: { lines: HistLine[]; stated: Record<string, PeriodValues> };
  flags: HistFlag[];
  warnings: string[];
}

// ---------- Management pack (YTD, projection, monthly, pipeline) ----------

export type RevenueType = 'Commercial' | 'Grant' | 'Other';

/**
 * How a line is projected for next quarter.
 * - fixed: an amount you type.
 * - percentOf: base line × rate. For a cost line the result is negative
 *   (cost = −(base × rate)), e.g. COGS = −(distribution sales × 0.62).
 */
export type ProjectionRule =
  | { mode: 'fixed'; amount: string }
  | { mode: 'percentOf'; baseLineId: string; rate: string };

export interface PackLine {
  id: string;
  label: string;
  kind: 'revenue' | 'cost';
  ytd: string;
  projection: ProjectionRule;
  revenueType?: RevenueType;
  costCategory?: string;
  oneOff: boolean;
}

export interface PackKpi {
  id: string;
  label: string;
  unit: string;
  ytdActual: string | null;
  target: string | null;
  /** flow = adds up over months (units shipped); stock = a level at a date (units on order). */
  kind: 'flow' | 'stock';
  /** Worked out by the app (e.g. signed & ordered pipeline), never typed. */
  derived?: 'pipeline';
}

export interface PackMonth {
  month: string; // YYYY-MM
  status: 'Open' | 'Closed';
  values: Record<string, string | null>; // line id -> amount
  kpis: Record<string, string | null>; // kpi id -> value
  cash: string | null;
}

export interface PipelineDeal {
  id: string;
  market: string;
  deal: string;
  stage: string;
  units: string | null;
  value: string | null;
  timing: string;
  notes: string;
}

export interface PackTarget {
  id: string;
  label: string;
  value: string | null;
}

export interface ManagementPack {
  kind: 'management';
  sourceName: string;
  importedAt: string;
  company: string;
  currency: string;
  fiscalYear: number;
  ytdMonths: number;
  monthsInQuarter: number;
  lines: PackLine[];
  kpis: PackKpi[];
  months: PackMonth[];
  pipeline: { stages: string[]; committedStages: string[]; deals: PipelineDeal[] };
  cashEndOfYtd: string | null;
  undrawnFunding: string | null;
  targets: PackTarget[];
  /** The workbook's own totals, kept only to check our recalculation against. */
  stated: {
    ytdRevenue: string | null;
    ytdCosts: string | null;
    ytdResult: string | null;
    projRevenue: string | null;
    projCosts: string | null;
    projResult: string | null;
  };
  warnings: string[];
}

export const DEFAULT_COMMITTED_STAGES = ['Signed agreement', 'Purchase order'];

// ---------- Files brought in through "Import a file" ----------

/** One line of a bank statement or any list of dated amounts. Money in is positive, money out negative. */
export interface ImportedTransaction {
  date: string; // YYYY-MM-DD
  description: string;
  amount: string;
  balance: string | null;
  category: string | null;
  /** The Monthly tracker line it belongs to. null = not income or a cost (a transfer, a loan). Missing = not decided yet. */
  line?: string | null;
  /** How the line was filled in without being asked: like last time, or from its wording. "no": the person emptied it. */
  hint?: 'before' | 'name' | 'no';
}

export interface ImportedPeriod {
  key: string;
  label: string;
  months: number | null;
  /** Last day, YYYY-MM-DD, when an AI read it from the document. Otherwise worked out from the label. */
  end?: string | null;
  /** A budget or a forecast is never mixed with actual figures. */
  plan?: boolean;
}
export interface ImportedLine {
  id: string;
  label: string;
  values: Record<string, string | null>;
  /** What the line is (see figures.ts), when an AI or the person said so. */
  what?: What;
  /** The title printed above it in the file, such as "Current liabilities". */
  under?: string;
}

interface DatasetBase {
  id: string;
  name: string;
  /** Currency of the file's amounts (no conversion is made). Missing means SGD. */
  currency?: string;
  /** File names it was built from, oldest first. */
  sources: string[];
  importedAt: string;
}

/** A list of dated amounts: bank statements, card statements, expense lists, invoice lists. */
export interface TransactionsDataset extends DatasetBase {
  kind: 'transactions';
  rows: ImportedTransaction[];
  /**
   * What this file has put in the Monthly tracker, by "month|line": its own amount, and the
   * tracker's figure right after. When the tracker shows another figure since, the note no longer counts.
   */
  filled?: Record<string, { amount: string; after: string }>;
  /** One invoice the company issued, not an account statement: its money arrives with the bank statement. */
  document?: boolean;
  /** What Claude pointed out about the payments when it matched them. */
  noticed?: { points: string[]; model: string; at: string };
}

/** A table of lines by period: a P&L, a budget, KPIs by month. */
export interface TableDataset extends DatasetBase {
  kind: 'table';
  periods: ImportedPeriod[];
  lines: ImportedLine[];
  /** Which statement it is, when an AI or the person said so. */
  about?: About;
  /** Where its figures were put, by period: "Financial statements", "Monthly tracker". */
  placed?: { at: string; where: string[] };
}

export type Dataset = TransactionsDataset | TableDataset;

// ---------- Bills & receipts ----------

/**
 * A supplier's bill, or a receipt for something already paid. It explains a
 * payment; it is not a second one, so it never adds an amount to the tracker.
 */
export interface Bill {
  id: string;
  type: 'bill' | 'receipt';
  supplier: string;
  date: string; // YYYY-MM-DD
  due: string | null;
  number: string;
  /** What was bought. */
  what: string;
  currency: string;
  /** Total with tax. Positive; negative for a supplier's credit note. */
  total: string;
  /** Tax included in the total, when printed. */
  gst: string | null;
  /** The Monthly tracker line. null = not income or a cost. Missing = not decided yet. */
  line?: string | null;
  /**
   * How it was paid. bank: a line of an imported statement (see paymentKey).
   * other: cash, a personal card… no: the person said there is no payment. Missing = nothing found yet.
   */
  paid?: { how: 'bank'; key: string } | { how: 'other' } | { how: 'no' };
  /** File it was read from, or null when typed in. */
  source: string | null;
  addedAt: string;
}

/** What each column of an imported file holds. */
export type ColumnRole = 'ignore' | 'date' | 'description' | 'amount' | 'in' | 'out' | 'balance' | 'category' | 'sign';

/** A layout confirmed once, recognised automatically next time a file with the same headings comes in. */
export interface SavedLayout {
  signature: string;
  kind: 'transactions' | 'table';
  name: string;
  sheet: string;
  headerRow: number;
  roles: ColumnRole[];
  dayFirst: boolean;
  labelCol: number;
  periodCols: number[];
  savedAt: string;
}
