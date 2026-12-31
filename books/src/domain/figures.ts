/**
 * What a line of a financial document is, so that its figures can go to the
 * right section. An AI names these codes when it reads a document; for a
 * spreadsheet they are worked out from the wording (see reporting/recognise.ts).
 */

export type About = 'income' | 'balance' | 'cashflow' | 'metrics' | 'other';

export type What =
  // income statement
  | 'revenue' | 'grant' | 'other-income' | 'cost-of-sales' | 'staff' | 'research' | 'rent' | 'fees' | 'marketing' | 'other-cost'
  | 'depreciation' | 'finance-cost' | 'interest-income' | 'fx' | 'tax'
  // balance sheet
  | 'cash' | 'current-asset' | 'fixed-asset' | 'current-liability' | 'long-liability' | 'equity'
  // cash flow statement
  | 'operating' | 'investing' | 'financing' | 'opening-cash' | 'closing-cash'
  // key figures ("cash" too)
  | 'amount' | 'count' | 'percent' | 'months'
  // everywhere
  | 'total' | 'skip';

interface Kind { code: What; label: string; about: About[]; /** Income statement row it adds to. */ category?: string }

export const WHATS: Kind[] = [
  { code: 'revenue', label: 'Revenue', about: ['income'], category: 'Revenue' },
  { code: 'grant', label: 'Government grant', about: ['income'], category: 'Government grants' },
  { code: 'other-income', label: 'Other income', about: ['income'], category: 'Other income' },
  { code: 'cost-of-sales', label: 'Cost of sales', about: ['income'], category: 'Cost of sales' },
  { code: 'staff', label: 'Staff cost', about: ['income'], category: 'Staff costs' },
  { code: 'research', label: 'Research & development', about: ['income'], category: 'Research & development' },
  { code: 'rent', label: 'Rent & utilities', about: ['income'], category: 'Rent & utilities' },
  { code: 'fees', label: 'Professional fees', about: ['income'], category: 'Professional & corporate fees' },
  { code: 'marketing', label: 'Sales, marketing & travel', about: ['income'], category: 'Sales, marketing & travel' },
  { code: 'other-cost', label: 'Other running cost', about: ['income'], category: 'Other G&A' },
  { code: 'depreciation', label: 'Depreciation', about: ['income'], category: 'Depreciation & amortisation' },
  { code: 'finance-cost', label: 'Interest & finance cost', about: ['income'], category: 'Finance costs' },
  { code: 'interest-income', label: 'Interest income', about: ['income'], category: 'Interest income' },
  { code: 'fx', label: 'Exchange gain or loss', about: ['income'], category: 'FX gain / (loss), net' },
  { code: 'tax', label: 'Income tax', about: ['income'] },
  { code: 'cash', label: 'Cash in the bank', about: ['balance', 'metrics'] },
  { code: 'current-asset', label: 'Current asset', about: ['balance'] },
  { code: 'fixed-asset', label: 'Long-term asset', about: ['balance'] },
  { code: 'current-liability', label: 'Current liability', about: ['balance'] },
  { code: 'long-liability', label: 'Long-term liability', about: ['balance'] },
  { code: 'equity', label: 'Equity', about: ['balance'] },
  { code: 'operating', label: 'Operating activities', about: ['cashflow'] },
  { code: 'investing', label: 'Investing activities', about: ['cashflow'] },
  { code: 'financing', label: 'Financing activities', about: ['cashflow'] },
  { code: 'opening-cash', label: 'Opening cash', about: ['cashflow'] },
  { code: 'closing-cash', label: 'Closing cash', about: ['cashflow'] },
  { code: 'amount', label: 'Key figure: an amount', about: ['metrics'] },
  { code: 'count', label: 'Key figure: a number', about: ['metrics'] },
  { code: 'percent', label: 'Key figure: a percentage', about: ['metrics'] },
  { code: 'months', label: 'Key figure: months', about: ['metrics'] },
  { code: 'total', label: 'Total (used to check)', about: ['income', 'balance', 'cashflow'] },
  { code: 'skip', label: 'Not used', about: ['income', 'balance', 'cashflow', 'metrics', 'other'] },
];

export const ABOUTS: [About, string][] = [
  ['income', 'Income statement (P&L)'], ['balance', 'Balance sheet'], ['cashflow', 'Cash flow statement'], ['metrics', 'Key figures'], ['other', 'Something else'],
];

const BY_CODE = new Map(WHATS.map((w) => [w.code, w]));
export const isWhat = (v: unknown): v is What => BY_CODE.has(v as What);
export const isAbout = (v: unknown): v is About => ABOUTS.some(([a]) => a === v);
export const whatLabel = (w: What) => BY_CODE.get(w)!.label;
export const categoryOf = (w: What) => BY_CODE.get(w)?.category ?? null;
export const fits = (w: What, about: About) => BY_CODE.get(w)?.about.includes(about) ?? false;
export const COSTS = new Set<What>(['cost-of-sales', 'staff', 'research', 'rent', 'fees', 'marketing', 'other-cost', 'depreciation', 'finance-cost']);
