import type { HistDetailLine, HistFlag, HistLine, HistPeriod, HistoricalSet, PeriodValues } from '../domain/datasets';
import type { BalanceRole } from '../domain/opening-balances';
import { amountAt, cell, dateAt, findRow, norm, quantityAt, slug, textAt, uniqueIds } from './grid';
import { getSheet, numberToCol, type Sheet, type Workbook } from './xlsx';

/**
 * Reads a "financial statements" workbook: a Hist_Data sheet with the detailed
 * P&L by line and category, plus Income Statement, Balance Sheet, Cash Flow
 * Statement and an optional Flags sheet. Periods are the columns of Hist_Data.
 */

export function looksLikeFinancialStatements(wb: Workbook): boolean {
  return ['Hist_Data', 'Balance Sheet', 'Income Statement', 'Cash Flow Statement'].every((n) => getSheet(wb, n));
}

interface PeriodCol {
  period: HistPeriod;
  col: string;
}

function readPeriods(hist: Sheet, warnings: string[]): { headerRow: number; cols: PeriodCol[] } {
  const headerRow = findRow(hist, 'B', 'Line item', { startsWith: true }) ?? 6;
  const cols: PeriodCol[] = [];
  for (let c = 4; c <= hist.maxCol; c++) {
    const col = numberToCol(c);
    const label = textAt(hist, col, headerRow);
    if (!label || norm(label) === 'flag') break;
    const basis = textAt(hist, col, headerRow + 1) || 'Reported';
    const endDate = dateAt(hist, col, headerRow + 2);
    cols.push({ col, period: { id: slug(`${label} ${basis}`), label, basis, months: null, endDate } });
  }
  if (cols.length === 0) warnings.push('No period columns found on Hist_Data.');
  return { headerRow, cols };
}

function valuesFor(sheet: Sheet, row: number, cols: PeriodCol[]): PeriodValues {
  const out: PeriodValues = {};
  for (const { col, period } of cols) out[period.id] = amountAt(sheet, col, row);
  return out;
}

const hasAny = (v: PeriodValues): boolean => Object.values(v).some((x) => x !== null);

function flagCol(sheet: Sheet, headerRow: number): string | null {
  for (let c = 1; c <= sheet.maxCol; c++) {
    const col = numberToCol(c);
    if (norm(textAt(sheet, col, headerRow)) === 'flag') return col;
  }
  return null;
}

function checkHeaders(sheet: Sheet, headerRow: number, cols: PeriodCol[], warnings: string[]): void {
  for (const { col, period } of cols) {
    const label = textAt(sheet, col, headerRow);
    if (label && label !== period.label) {
      warnings.push(`${sheet.name}: column ${col} says "${label}" but Hist_Data says "${period.label}".`);
    }
  }
}

export function importFinancialStatements(wb: Workbook, sourceName: string): HistoricalSet {
  const warnings: string[] = [];
  const hist = getSheet(wb, 'Hist_Data')!;
  const is = getSheet(wb, 'Income Statement')!;
  const bs = getSheet(wb, 'Balance Sheet')!;
  const cf = getSheet(wb, 'Cash Flow Statement')!;

  const company = textAt(hist, 'B', 2) || 'Company';
  const { headerRow, cols } = readPeriods(hist, warnings);

  // Months in each period come from the income statement.
  const isHeader = findRow(is, 'B', 'S$') ?? 5;
  checkHeaders(is, isHeader, cols, warnings);
  const monthsRow = findRow(is, 'B', 'Months in period');
  for (const pc of cols) {
    const months = monthsRow ? quantityAt(is, pc.col, monthsRow) : null;
    pc.period.months = months ? Number(months) : null;
  }

  // ----- Detailed P&L lines -----
  const histFlagCol = flagCol(hist, headerRow);
  const lastLine = findRow(hist, 'B', 'Profit / (loss) before tax - sum of line items', { startsWith: true });
  const detail: HistDetailLine[] = [];
  for (let r = headerRow + 3; r < (lastLine ?? hist.maxRow + 1); r++) {
    const label = textAt(hist, 'B', r);
    const category = textAt(hist, 'C', r);
    if (!label || !category) continue;
    const flag = histFlagCol ? textAt(hist, histFlagCol, r) : '';
    detail.push({ id: slug(label), label, category, values: valuesFor(hist, r, cols), ...(flag ? { flag } : {}) });
  }
  if (detail.length === 0) warnings.push('No detailed P&L lines found on Hist_Data.');
  const filedRow = findRow(hist, 'B', 'Profit / (loss) before tax - per filed statements', { startsWith: true });
  const filedPbt = filedRow ? valuesFor(hist, filedRow, cols) : {};
  if (!filedRow) warnings.push('No "per filed statements" profit row found, so the filed-figure check is skipped.');

  // ----- Income statement (stated figures, used only for checking) -----
  const incomeStatementStated: Record<string, PeriodValues> = {};
  const isStop = findRow(is, 'B', 'Key operating metrics') ?? is.maxRow + 1;
  for (let r = isHeader + 1; r < isStop; r++) {
    const label = textAt(is, 'B', r);
    if (!label || label.startsWith('%') || norm(label) === 'months in period') continue;
    const values = valuesFor(is, r, cols);
    if (hasAny(values)) incomeStatementStated[slug(label)] = values;
  }

  // ----- Balance sheet -----
  const bsHeader = findRow(bs, 'B', 'S$') ?? 5;
  checkHeaders(bs, bsHeader, cols, warnings);
  const bsFlagCol = flagCol(bs, bsHeader);
  const bsLines: HistLine[] = [];
  const bsStated: Record<string, PeriodValues> = {};
  let role: BalanceRole | null = null;
  let group: 'current' | 'non-current' = 'current';
  for (let r = bsHeader + 1; r <= bs.maxRow; r++) {
    const label = textAt(bs, 'B', r);
    if (!label) continue;
    const n = norm(label);
    if (n.startsWith('check') || n.startsWith('credit & liquidity')) break;
    if (n === 'assets' || n === 'liabilities' || n === 'equity') {
      role = n === 'assets' ? 'asset' : n === 'liabilities' ? 'liability' : 'equity';
      group = 'current';
      continue;
    }
    const values = valuesFor(bs, r, cols);
    if (n.startsWith('total')) {
      bsStated[slug(label)] = values;
      if (n === 'total current assets' || n === 'total current liabilities') group = 'non-current';
      continue;
    }
    if (!hasAny(values)) continue;
    if (!role) {
      warnings.push(`Balance Sheet row ${r} ("${label}") sits outside the Assets / Liabilities / Equity sections and was skipped.`);
      continue;
    }
    const flag = bsFlagCol ? textAt(bs, bsFlagCol, r) : '';
    bsLines.push({
      id: slug(label), label, values, role,
      ...(role !== 'equity' ? { group } : {}),
      ...(flag ? { flag } : {}),
    });
  }

  // ----- Cash flow statement -----
  const cfHeader = findRow(cf, 'B', 'S$') ?? 5;
  checkHeaders(cf, cfHeader, cols, warnings);
  const cfFlagCol = flagCol(cf, cfHeader);
  const cfLines: HistLine[] = [];
  const cfStated: Record<string, PeriodValues> = {};
  let section: HistLine['section'] | null = null;
  for (let r = cfHeader + 1; r <= cf.maxRow; r++) {
    const label = textAt(cf, 'B', r);
    if (!label) continue;
    const n = norm(label);
    if (n.startsWith('cash flow metrics')) break;
    if (n === 'operating activities') { section = 'operating'; continue; }
    if (n === 'investing activities') { section = 'investing'; continue; }
    if (n === 'financing activities') { section = 'financing'; continue; }
    const values = valuesFor(cf, r, cols);
    if (/^(cash flow from|net change in cash|opening cash|closing cash|difference)/.test(n)) {
      cfStated[slug(label)] = values;
      continue;
    }
    if (!hasAny(values) || !section) continue;
    const flag = cfFlagCol ? textAt(cf, cfFlagCol, r) : '';
    cfLines.push({ id: slug(label), label, values, section, ...(flag ? { flag } : {}) });
  }

  // ----- Flags (issues found in the filed accounts) -----
  const flags: HistFlag[] = [];
  const flagSheet = getSheet(wb, 'Flags');
  if (flagSheet) {
    const top = findRow(flagSheet, 'C', 'Issue') ?? 2;
    for (let r = top + 1; r <= flagSheet.maxRow; r++) {
      const code = textAt(flagSheet, 'B', r);
      if (!code) continue;
      const amountCell = cell(flagSheet, 'E', r);
      flags.push({
        code,
        title: textAt(flagSheet, 'C', r),
        what: textAt(flagSheet, 'D', r),
        amount: typeof amountCell === 'number' ? amountAt(flagSheet, 'E', r) : null,
        source: textAt(flagSheet, 'F', r),
      });
    }
  }

  return {
    kind: 'historical',
    sourceName,
    importedAt: new Date().toISOString(),
    company,
    currency: 'SGD',
    periods: cols.map((c) => c.period),
    detail: uniqueIds(detail),
    filedPbt,
    incomeStatementStated,
    balanceSheet: { lines: uniqueIds(bsLines), stated: bsStated },
    cashFlow: { lines: uniqueIds(cfLines), stated: cfStated },
    flags,
    warnings,
  };
}
