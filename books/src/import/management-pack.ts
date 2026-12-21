import {
  DEFAULT_COMMITTED_STAGES,
  type ManagementPack, type PackKpi, type PackLine, type PackMonth, type PackTarget,
  type PipelineDeal, type ProjectionRule, type RevenueType,
} from '../domain/datasets';
import { amountAt, dateAt, findRow, norm, quantityAt, rateAt, slug, textAt, uniqueIds } from './grid';
import { getSheet, numberToCol, type Sheet, type Workbook } from './xlsx';

/**
 * Reads an investor-reporting workbook: an Inputs control panel, a YTD sheet,
 * a next-quarter projection sheet, a Monthly Actuals tracker and a Pipeline.
 * Sheets are found by name pattern and rows by label, never by fixed address.
 */

const findSheet = (wb: Workbook, test: (name: string) => boolean): Sheet | undefined =>
  wb.sheets.find((s) => test(norm(s.name)));

const ytdSheetOf = (wb: Workbook) => findSheet(wb, (n) => n.endsWith('ytd') && !n.includes('dashboard'));
const projSheetOf = (wb: Workbook) => findSheet(wb, (n) => n.includes('projection'));

export function looksLikeManagementPack(wb: Workbook): boolean {
  return Boolean(getSheet(wb, 'Inputs') && ytdSheetOf(wb) && projSheetOf(wb));
}

interface RawLine {
  label: string;
  kind: 'revenue' | 'cost';
  row: number;
  amount: string | null;
}

/** Revenue rows under "Revenue" up to "Total Revenue", cost rows under "Cost" up to "Total Costs". */
function readPnlSheet(sheet: Sheet) {
  const revHeader = findRow(sheet, 'B', 'Revenue') ?? 2;
  let valueCol = 'G';
  for (let c = 3; c <= sheet.maxCol; c++) {
    if (textAt(sheet, numberToCol(c), revHeader) === 'S$') valueCol = numberToCol(c);
  }
  const revTotal = findRow(sheet, 'B', 'Total Revenue');
  const costHeader = findRow(sheet, 'B', 'Cost', { from: (revTotal ?? revHeader) + 1 });
  const costTotal = findRow(sheet, 'B', 'Total Costs');
  const resultRow = findRow(sheet, 'B', 'Earnings', { startsWith: true });
  const lines: RawLine[] = [];
  const take = (from: number, to: number, kind: 'revenue' | 'cost') => {
    for (let r = from; r < to; r++) {
      const label = textAt(sheet, 'B', r);
      if (label) lines.push({ label, kind, row: r, amount: amountAt(sheet, valueCol, r) });
    }
  };
  if (revTotal) take(revHeader + 1, revTotal, 'revenue');
  if (costHeader && costTotal) take(costHeader + 1, costTotal, 'cost');
  return {
    lines,
    valueCol,
    totalRevenue: revTotal ? amountAt(sheet, valueCol, revTotal) : null,
    totalCosts: costTotal ? amountAt(sheet, valueCol, costTotal) : null,
    result: resultRow ? amountAt(sheet, valueCol, resultRow) : null,
  };
}

/** Rows under a header row until the first blank label. */
function tableRows(sheet: Sheet, headerRow: number | null): number[] {
  if (!headerRow) return [];
  const rows: number[] = [];
  for (let r = headerRow + 1; r <= sheet.maxRow; r++) {
    if (!textAt(sheet, 'B', r)) break;
    rows.push(r);
  }
  return rows;
}

function inputValue(inputs: Sheet, label: string): string | null {
  const r = findRow(inputs, 'B', label, { startsWith: true });
  return r ? quantityAt(inputs, 'C', r) : null;
}

/**
 * Recognises "=-G4*Inputs!C61" (cost = −(line in row 4 × an Inputs rate))
 * and "=G4*Inputs!C61" (revenue = line × rate). Anything else stays a fixed amount.
 */
function ruleFromFormula(
  formula: string | undefined,
  proj: Sheet,
  inputs: Sheet,
  valueCol: string,
): { baseLabel: string; rate: string } | null {
  if (!formula) return null;
  const m = new RegExp(`^-?\\$?${valueCol}\\$?(\\d+)\\*Inputs!\\$?([A-Z]+)\\$?(\\d+)$`).exec(formula.replace(/\s/g, ''));
  if (!m) return null;
  const baseLabel = textAt(proj, 'B', Number(m[1]));
  const rate = rateAt(inputs, m[2]!, Number(m[3]));
  return baseLabel && rate ? { baseLabel, rate } : null;
}

export function importManagementPack(wb: Workbook, sourceName: string): ManagementPack {
  const warnings: string[] = [];
  const inputs = getSheet(wb, 'Inputs')!;
  const ytdSheet = ytdSheetOf(wb)!;
  const projSheet = projSheetOf(wb)!;

  const company = textAt(inputs, 'C', findRow(inputs, 'B', 'Company') ?? 6) || 'Company';
  const currencyText = textAt(inputs, 'C', findRow(inputs, 'B', 'Currency') ?? 7);
  const currency = currencyText === 'S$' || currencyText === 'SGD' || !currencyText ? 'SGD' : currencyText;
  const fiscalYear = Number(inputValue(inputs, 'Fiscal year') ?? new Date().getFullYear());
  const ytdMonths = Number(inputValue(inputs, 'YTD months elapsed') ?? 0);
  const monthsInQuarter = Number(inputValue(inputs, 'Months in next quarter') ?? 3);
  if (!ytdMonths) warnings.push('"YTD months elapsed" is empty on Inputs, so monthly averages cannot be worked out.');

  // ----- Classifications -----
  const revenueTypes = new Map<string, RevenueType>();
  for (const r of tableRows(inputs, findRow(inputs, 'B', 'Revenue line'))) {
    const t = textAt(inputs, 'C', r);
    if (t === 'Commercial' || t === 'Grant' || t === 'Other') revenueTypes.set(norm(textAt(inputs, 'B', r)), t);
  }
  const costCats = new Map<string, { category: string; oneOff: boolean }>();
  for (const r of tableRows(inputs, findRow(inputs, 'B', 'Cost line'))) {
    costCats.set(norm(textAt(inputs, 'B', r)), {
      category: textAt(inputs, 'C', r) || 'Uncategorised',
      oneOff: textAt(inputs, 'D', r).toUpperCase() === 'Y',
    });
  }

  // ----- YTD and projection lines -----
  const ytd = readPnlSheet(ytdSheet);
  const proj = readPnlSheet(projSheet);
  const projByLabel = new Map(proj.lines.map((l) => [norm(l.label), l]));
  const lines: PackLine[] = [];
  for (const l of ytd.lines) {
    const p = projByLabel.get(norm(l.label));
    if (!p) warnings.push(`"${l.label}" has no row in ${projSheet.name}; its projection starts at 0.`);
    const rule = p ? ruleFromFormula(projSheet.formulas.get(`${proj.valueCol}${p.row}`), projSheet, inputs, proj.valueCol) : null;
    let projection: ProjectionRule = { mode: 'fixed', amount: p?.amount ?? '0.00' };
    if (rule) projection = { mode: 'percentOf', baseLineId: slug(rule.baseLabel), rate: rule.rate };
    const line: PackLine = { id: slug(l.label), label: l.label, kind: l.kind, ytd: l.amount ?? '0.00', projection, oneOff: false };
    if (l.kind === 'revenue') {
      line.revenueType = revenueTypes.get(norm(l.label)) ?? 'Other';
      if (!revenueTypes.has(norm(l.label))) warnings.push(`"${l.label}" has no revenue type on Inputs; it is counted as Other.`);
    } else {
      const c = costCats.get(norm(l.label));
      line.costCategory = c?.category ?? 'Uncategorised';
      line.oneOff = c?.oneOff ?? false;
      if (!c) warnings.push(`"${l.label}" has no cost category on Inputs.`);
    }
    lines.push(line);
  }
  for (const p of proj.lines) {
    if (!lines.some((l) => norm(l.label) === norm(p.label))) {
      warnings.push(`"${p.label}" appears only in ${projSheet.name}; it was added with a YTD of 0.`);
      lines.push({ id: slug(p.label), label: p.label, kind: p.kind, ytd: '0.00', projection: { mode: 'fixed', amount: p.amount ?? '0.00' }, oneOff: false });
    }
  }

  // ----- KPIs -----
  const kpis: PackKpi[] = tableRows(inputs, findRow(inputs, 'B', 'KPI')).map((r) => {
    const label = textAt(inputs, 'B', r);
    return {
      id: slug(label),
      label,
      unit: textAt(inputs, 'E', r),
      ytdActual: quantityAt(inputs, 'C', r),
      target: quantityAt(inputs, 'D', r),
      kind: /shipped/i.test(label) ? 'flow' : 'stock',
      ...(/pipeline/i.test(label) ? { derived: 'pipeline' as const } : {}),
    };
  });

  // ----- Monthly actuals -----
  const months: PackMonth[] = [];
  const monthly = getSheet(wb, 'Monthly Actuals');
  if (monthly) {
    const header = findRow(monthly, 'B', 'S$') ?? 5;
    const statusRow = findRow(monthly, 'B', 'Month status');
    const monthCols: { col: string; month: string }[] = [];
    for (let c = 3; c <= monthly.maxCol; c++) {
      const col = numberToCol(c);
      const iso = dateAt(monthly, col, header);
      if (!iso) break;
      monthCols.push({ col, month: iso.slice(0, 7) });
    }
    const lineByLabel = new Map(lines.map((l) => [norm(l.label), l.id]));
    const kpiByLabel = new Map(kpis.map((k) => [norm(k.label), k.id]));
    for (const { col, month } of monthCols) {
      const status = statusRow && textAt(monthly, col, statusRow) === 'Closed' ? 'Closed' : 'Open';
      const pm: PackMonth = { month, status, values: {}, kpis: {}, cash: null };
      for (let r = header + 1; r <= monthly.maxRow; r++) {
        const label = norm(textAt(monthly, 'B', r));
        if (!label) continue;
        const lineId = lineByLabel.get(label);
        const kpiId = kpiByLabel.get(label);
        if (lineId) pm.values[lineId] = amountAt(monthly, col, r);
        else if (kpiId) pm.kpis[kpiId] = quantityAt(monthly, col, r);
        else if (label.startsWith('cash balance')) pm.cash = amountAt(monthly, col, r);
      }
      months.push(pm);
    }
  } else {
    warnings.push('No "Monthly Actuals" sheet found.');
  }

  // ----- Pipeline -----
  const stages: string[] = [];
  const deals: PipelineDeal[] = [];
  const pipe = getSheet(wb, 'Pipeline');
  if (pipe) {
    const summary = findRow(pipe, 'B', 'Summary by stage');
    const totalRow = findRow(pipe, 'B', 'Total pipeline');
    if (summary && totalRow) for (let r = summary + 1; r < totalRow; r++) {
      const s = textAt(pipe, 'B', r);
      if (s) stages.push(s);
    }
    for (const r of tableRows(pipe, findRow(pipe, 'B', 'Market'))) {
      const market = textAt(pipe, 'B', r);
      deals.push({
        id: slug(`${market} ${textAt(pipe, 'C', r)}`),
        market,
        deal: textAt(pipe, 'C', r),
        stage: textAt(pipe, 'D', r),
        units: quantityAt(pipe, 'E', r),
        value: amountAt(pipe, 'F', r),
        timing: textAt(pipe, 'G', r),
        notes: textAt(pipe, 'H', r),
      });
      const st = textAt(pipe, 'D', r);
      if (st && !stages.includes(st)) stages.push(st);
    }
  }

  // ----- Targets and other inputs -----
  const targets: PackTarget[] = [];
  // The section header reads like "5. Targets".
  let targetHeader: number | null = null;
  for (let r = 1; r <= inputs.maxRow && !targetHeader; r++) {
    if (/^(\d+\.\s*)?targets$/i.test(textAt(inputs, 'B', r))) targetHeader = r;
  }
  for (const r of tableRows(inputs, targetHeader)) {
    const label = textAt(inputs, 'B', r);
    targets.push({ id: slug(label), label, value: quantityAt(inputs, 'C', r) });
  }
  const cashRow = findRow(inputs, 'B', 'Cash balance at end of YTD period');
  const undrawnRow = findRow(inputs, 'B', 'Undrawn committed funding', { startsWith: true });

  return {
    kind: 'management',
    sourceName,
    importedAt: new Date().toISOString(),
    company,
    currency,
    fiscalYear,
    ytdMonths,
    monthsInQuarter,
    lines: uniqueIds(lines),
    kpis: uniqueIds(kpis),
    months,
    pipeline: {
      stages,
      committedStages: DEFAULT_COMMITTED_STAGES.filter((s) => stages.includes(s)),
      deals: uniqueIds(deals),
    },
    cashEndOfYtd: cashRow ? amountAt(inputs, 'C', cashRow) : null,
    undrawnFunding: undrawnRow ? amountAt(inputs, 'C', undrawnRow) : null,
    targets,
    stated: {
      ytdRevenue: ytd.totalRevenue,
      ytdCosts: ytd.totalCosts,
      ytdResult: ytd.result,
      projRevenue: proj.totalRevenue,
      projCosts: proj.totalCosts,
      projResult: proj.result,
    },
    warnings,
  };
}

