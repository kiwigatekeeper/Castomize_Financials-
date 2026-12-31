import { Money } from '../domain/money';
import type { HistLine, HistPeriod, HistoricalSet, PeriodValues } from '../domain/datasets';
import { slug } from '../import/grid';

/**
 * Rebuilds the historical statements from their line items, instead of trusting
 * the totals typed or calculated in Excel. Every rebuilt total is compared with
 * the figure the workbook shows (see reporting/checks.ts).
 */

export type Row = {
  id: string;
  label: string;
  kind: 'line' | 'subtotal' | 'total' | 'heading';
  values: Record<string, Money | null>;
  stated?: PeriodValues;
  flag?: string;
};

const val = (v: string | null | undefined): Money | null => (v == null ? null : Money.of(v));
const sumOf = (xs: (Money | null)[]): Money => Money.sum(xs.map((x) => x ?? Money.zero()));

/** The layout of the income statement, by category of the detailed P&L. */
const IS_LAYOUT: { label: string; kind: Row['kind']; categories?: string[]; of?: string[] }[] = [
  { label: 'Revenue', kind: 'line', categories: ['Revenue'] },
  { label: 'Cost of sales', kind: 'line', categories: ['Cost of sales'] },
  { label: 'Gross profit', kind: 'subtotal', of: ['Revenue', 'Cost of sales'] },
  { label: 'Staff costs', kind: 'line', categories: ['Staff costs'] },
  { label: 'Research & development', kind: 'line', categories: ['Research & development'] },
  { label: 'Rent & utilities', kind: 'line', categories: ['Rent & utilities'] },
  { label: 'Professional & corporate fees', kind: 'line', categories: ['Professional & corporate fees'] },
  { label: 'Sales, marketing & travel', kind: 'line', categories: ['Sales, marketing & travel'] },
  { label: 'Other G&A', kind: 'line', categories: ['Other G&A'] },
  {
    label: 'Total operating expenses (excl. D&A)', kind: 'subtotal',
    of: ['Staff costs', 'Research & development', 'Rent & utilities', 'Professional & corporate fees', 'Sales, marketing & travel', 'Other G&A'],
  },
  { label: 'Core EBITDA (excl. grants)', kind: 'subtotal', of: ['Gross profit', 'Total operating expenses (excl. D&A)'] },
  { label: 'Government grants', kind: 'line', categories: ['Government grants'] },
  { label: 'Reported EBITDA (incl. grants)', kind: 'subtotal', of: ['Core EBITDA (excl. grants)', 'Government grants'] },
  { label: 'Depreciation & amortisation', kind: 'line', categories: ['Depreciation & amortisation'] },
  { label: 'EBIT', kind: 'subtotal', of: ['Reported EBITDA (incl. grants)', 'Depreciation & amortisation'] },
  { label: 'Interest income', kind: 'line', categories: ['Interest income'] },
  { label: 'FX gain / (loss), net', kind: 'line', categories: ['FX gain / (loss), net'] },
  { label: 'Other income', kind: 'line', categories: ['Other income'] },
  { label: 'Profit / (loss) before tax', kind: 'total', of: ['EBIT', 'Interest income', 'FX gain / (loss), net', 'Other income', 'Other (not in the layout)'] },
];

export function knownCategories(): string[] {
  return IS_LAYOUT.flatMap((r) => r.categories ?? []);
}

/** The detailed P&L lines that add up to one income-statement row (empty for subtotals). */
export function detailLinesFor(set: HistoricalSet, rowId: string): HistoricalSet['detail'] {
  if (rowId === 'other-not-in-the-layout') {
    const known = new Set(knownCategories());
    return set.detail.filter((d) => !known.has(d.category));
  }
  const spec = IS_LAYOUT.find((r) => slug(r.label) === rowId);
  return spec?.categories ? set.detail.filter((d) => spec.categories!.includes(d.category)) : [];
}

export function incomeStatement(set: HistoricalSet): Row[] {
  const byLabel = new Map<string, Row>();
  const rows: Row[] = [];
  const known = new Set(knownCategories());
  const unknown = set.detail.filter((d) => !known.has(d.category));

  const add = (row: Row) => { rows.push(row); byLabel.set(row.label, row); };
  for (const spec of IS_LAYOUT) {
    if (spec.label === 'Profit / (loss) before tax' && unknown.length) {
      // Why: a category we do not recognise must still count, never silently drop out.
      const values: Row['values'] = {};
      for (const p of set.periods) values[p.id] = sumOf(unknown.map((d) => val(d.values[p.id])));
      add({ id: 'other-not-in-the-layout', label: 'Other (not in the layout)', kind: 'line', values });
    }
    const values: Row['values'] = {};
    for (const p of set.periods) {
      if (spec.categories) {
        values[p.id] = sumOf(set.detail.filter((d) => spec.categories!.includes(d.category)).map((d) => val(d.values[p.id])));
      } else {
        values[p.id] = sumOf((spec.of ?? []).map((l) => byLabel.get(l)?.values[p.id] ?? null));
      }
    }
    const flags = spec.categories
      ? [...new Set(set.detail.filter((d) => spec.categories!.includes(d.category) && d.flag).map((d) => d.flag!))]
      : [];
    add({
      id: slug(spec.label),
      label: spec.label,
      kind: spec.kind,
      values,
      stated: set.incomeStatementStated[slug(spec.label)],
      ...(flags.length ? { flag: flags.join(', ') } : {}),
    });
  }
  const tax = set.incomeStatementStated[slug('Income tax expense')];
  const taxValues: Row['values'] = {};
  const netValues: Row['values'] = {};
  for (const p of set.periods) {
    taxValues[p.id] = val(tax?.[p.id]) ?? Money.zero();
    netValues[p.id] = byLabel.get('Profit / (loss) before tax')!.values[p.id]!.plus(taxValues[p.id]!);
  }
  add({ id: 'income-tax-expense', label: 'Income tax expense', kind: 'line', values: taxValues, stated: tax });
  add({ id: 'net-income-loss', label: 'Net income / (loss)', kind: 'total', values: netValues, stated: set.incomeStatementStated[slug('Net income / (loss)')] });
  return rows;
}

export interface BalanceSheetView {
  rows: Row[];
  /** Assets − (Liabilities + Equity) per period: must be zero. */
  gap: Record<string, Money>;
}

/** The workbook's own total for a row: exact label first, then a label that starts the same. */
const pick = (stated: Record<string, PeriodValues>, key: string): PeriodValues | undefined =>
  stated[key] ?? Object.entries(stated).find(([k]) => k.startsWith(`${key}-`))?.[1];

export function balanceSheet(set: HistoricalSet): BalanceSheetView {
  const { lines, stated } = set.balanceSheet;
  const total = (filter: (l: HistLine) => boolean): Row['values'] => {
    const out: Row['values'] = {};
    for (const p of set.periods) out[p.id] = sumOf(lines.filter(filter).map((l) => val(l.values[p.id])));
    return out;
  };
  const lineRows = (filter: (l: HistLine) => boolean): Row[] =>
    lines.filter(filter).map((l) => ({
      id: l.id, label: l.label, kind: 'line',
      values: Object.fromEntries(set.periods.map((p) => [p.id, val(l.values[p.id])])),
      ...(l.flag ? { flag: l.flag } : {}),
    }));

  const ca = total((l) => l.role === 'asset' && l.group === 'current');
  const nca = total((l) => l.role === 'asset' && l.group === 'non-current');
  const ta = total((l) => l.role === 'asset');
  const cl = total((l) => l.role === 'liability' && l.group === 'current');
  const ncl = total((l) => l.role === 'liability' && l.group === 'non-current');
  const tl = total((l) => l.role === 'liability');
  const eq = total((l) => l.role === 'equity');
  const tle: Row['values'] = {};
  const gap: Record<string, Money> = {};
  for (const p of set.periods) {
    tle[p.id] = tl[p.id]!.plus(eq[p.id]!);
    gap[p.id] = ta[p.id]!.minus(tle[p.id]!);
  }

  const rows: Row[] = [
    { id: 'h-assets', label: 'Assets', kind: 'heading', values: {} },
    ...lineRows((l) => l.role === 'asset' && l.group === 'current'),
    { id: 'total-current-assets', label: 'Total current assets', kind: 'subtotal', values: ca, stated: pick(stated, 'total-current-assets') },
    ...lineRows((l) => l.role === 'asset' && l.group === 'non-current'),
    { id: 'total-non-current-assets', label: 'Total non-current assets', kind: 'subtotal', values: nca, stated: pick(stated, 'total-non-current-assets') },
    { id: 'total-assets', label: 'Total assets', kind: 'total', values: ta, stated: pick(stated, 'total-assets') },
    { id: 'h-liabilities', label: 'Liabilities', kind: 'heading', values: {} },
    ...lineRows((l) => l.role === 'liability' && l.group === 'current'),
    { id: 'total-current-liabilities', label: 'Total current liabilities', kind: 'subtotal', values: cl, stated: pick(stated, 'total-current-liabilities') },
    ...lineRows((l) => l.role === 'liability' && l.group === 'non-current'),
    { id: 'total-non-current-liabilities', label: 'Total non-current liabilities', kind: 'subtotal', values: ncl, stated: pick(stated, 'total-non-current-liabilities') },
    { id: 'total-liabilities', label: 'Total liabilities', kind: 'total', values: tl, stated: pick(stated, 'total-liabilities') },
    { id: 'h-equity', label: 'Equity', kind: 'heading', values: {} },
    ...lineRows((l) => l.role === 'equity'),
    { id: 'total-equity', label: 'Total equity', kind: 'subtotal', values: eq, stated: pick(stated, 'total-equity') },
    { id: 'total-liabilities-and-equity', label: 'Total liabilities & equity', kind: 'total', values: tle, stated: pick(stated, 'total-liabilities-and-equity') },
  ];
  return { rows, gap };
}

export interface CashFlowView {
  rows: Row[];
  closingDerived: Record<string, Money>;
  closingPerBalanceSheet: Record<string, Money | null>;
  opening: Record<string, Money | null>;
}

export function cashFlow(set: HistoricalSet): CashFlowView {
  const { lines, stated } = set.cashFlow;
  const sectionRows = (s: HistLine['section']): Row[] =>
    lines.filter((l) => l.section === s).map((l) => ({
      id: l.id, label: l.label, kind: 'line',
      values: Object.fromEntries(set.periods.map((p) => [p.id, val(l.values[p.id])])),
      ...(l.flag ? { flag: l.flag } : {}),
    }));
  const total = (s: HistLine['section']): Row['values'] => {
    const out: Row['values'] = {};
    for (const p of set.periods) out[p.id] = sumOf(lines.filter((l) => l.section === s).map((l) => val(l.values[p.id])));
    return out;
  };
  const cfo = total('operating');
  const cfi = total('investing');
  const cff = total('financing');
  const exchange = total('exchange');
  const net: Row['values'] = {};
  const closingDerived: Record<string, Money> = {};
  const opening: Record<string, Money | null> = {};
  const openingStated = pick(stated, 'opening-cash');
  for (const p of set.periods) {
    net[p.id] = cfo[p.id]!.plus(cfi[p.id]!).plus(cff[p.id]!);
    opening[p.id] = val(openingStated?.[p.id]);
    closingDerived[p.id] = (opening[p.id] ?? Money.zero()).plus(net[p.id]!).plus(exchange[p.id]!);
  }
  const cashLine = set.balanceSheet.lines.find((l) => l.role === 'asset' && /^cash/i.test(l.label));
  const closingPerBalanceSheet: Record<string, Money | null> = {};
  for (const p of set.periods) closingPerBalanceSheet[p.id] = val(cashLine?.values[p.id]);

  const rows: Row[] = [
    { id: 'h-operating', label: 'Operating activities', kind: 'heading', values: {} },
    ...sectionRows('operating'),
    { id: 'cfo', label: 'Cash flow from operating activities', kind: 'subtotal', values: cfo, stated: pick(stated, 'cash-flow-from-operating') },
    { id: 'h-investing', label: 'Investing activities', kind: 'heading', values: {} },
    ...sectionRows('investing'),
    { id: 'cfi', label: 'Cash flow from investing activities', kind: 'subtotal', values: cfi, stated: pick(stated, 'cash-flow-from-investing') },
    { id: 'h-financing', label: 'Financing activities', kind: 'heading', values: {} },
    ...sectionRows('financing'),
    { id: 'cff', label: 'Cash flow from financing activities', kind: 'subtotal', values: cff, stated: pick(stated, 'cash-flow-from-financing') },
    { id: 'net-change', label: 'Net change in cash', kind: 'total', values: net, stated: pick(stated, 'net-change-in-cash') },
    { id: 'opening-cash', label: 'Opening cash', kind: 'line', values: opening },
    ...sectionRows('exchange'),
    { id: 'closing-derived', label: 'Closing cash (opening + net change)', kind: 'total', values: closingDerived },
    { id: 'closing-bs', label: 'Cash per balance sheet', kind: 'line', values: closingPerBalanceSheet },
  ];
  return { rows, closingDerived, closingPerBalanceSheet, opening };
}

/** The period that comes just before `p`, preferring a restated version of that year. */
export function priorPeriod(set: HistoricalSet, p: HistPeriod): HistPeriod | null {
  if (!p.endDate) return null;
  const earlier = set.periods.filter((q) => q.endDate && q.endDate < p.endDate!);
  if (!earlier.length) return null;
  const lastEnd = earlier.map((q) => q.endDate!).sort().at(-1);
  const sameEnd = earlier.filter((q) => q.endDate === lastEnd);
  return sameEnd.find((q) => /restated/i.test(q.basis)) ?? sameEnd.at(-1)!;
}

/** The periods to show by default: one per year, restated where there is a choice. */
export function mainPeriods(set: HistoricalSet): HistPeriod[] {
  return set.periods.filter((p) => {
    const twins = set.periods.filter((q) => q.endDate === p.endDate);
    if (twins.length === 1) return true;
    return /restated/i.test(p.basis);
  });
}
