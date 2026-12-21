/**
 * Chart of accounts. The structure follows the build spec (section 4).
 * The starter list below is a small Singapore company chart. It is data, not logic:
 * accounts can be renamed or added in Settings without touching the engine.
 */

export type AccountClass = 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE';

export type AccountType =
  | 'BANK' | 'CURRENT_ASSET' | 'INVENTORY' | 'PREPAYMENT' | 'FIXED_ASSET' | 'NON_CURRENT_ASSET'
  | 'CURRENT_LIABILITY' | 'LIABILITY' | 'NON_CURRENT_LIABILITY'
  | 'EQUITY'
  | 'REVENUE' | 'OTHER_INCOME'
  | 'DIRECT_COSTS' | 'EXPENSE' | 'DEPRECIATION';

export const CLASS_OF: Record<AccountType, AccountClass> = {
  BANK: 'ASSET', CURRENT_ASSET: 'ASSET', INVENTORY: 'ASSET', PREPAYMENT: 'ASSET',
  FIXED_ASSET: 'ASSET', NON_CURRENT_ASSET: 'ASSET',
  CURRENT_LIABILITY: 'LIABILITY', LIABILITY: 'LIABILITY', NON_CURRENT_LIABILITY: 'LIABILITY',
  EQUITY: 'EQUITY',
  REVENUE: 'REVENUE', OTHER_INCOME: 'REVENUE',
  DIRECT_COSTS: 'EXPENSE', EXPENSE: 'EXPENSE', DEPRECIATION: 'EXPENSE',
};

/** System accounts can be renamed but never deleted, archived or re-typed. */
export type SystemKey =
  | 'AR' | 'AP' | 'GST' | 'RETAINED_EARNINGS' | 'ROUNDING' | 'REALISED_FX' | 'UNREALISED_FX'
  | 'SUSPENSE' | 'HISTORICAL_ADJUSTMENT';

export interface Account {
  code: string;
  name: string;
  type: AccountType;
  systemKey?: SystemKey;
  currency?: string; // only for bank accounts or foreign-currency balances
  note?: string;
}

export const STARTER_CHART: Account[] = [
  { code: '1000', name: 'Bank – operating account', type: 'BANK' },
  { code: '1100', name: 'Accounts receivable', type: 'CURRENT_ASSET', systemKey: 'AR' },
  { code: '1200', name: 'Prepayments and deposits', type: 'PREPAYMENT' },
  { code: '1300', name: 'Amount due from shareholders', type: 'CURRENT_ASSET' },
  { code: '1500', name: 'Plant and equipment', type: 'FIXED_ASSET' },
  { code: '1510', name: 'Accumulated depreciation – plant and equipment', type: 'FIXED_ASSET' },
  { code: '2000', name: 'Accounts payable', type: 'CURRENT_LIABILITY', systemKey: 'AP' },
  { code: '2100', name: 'Other creditors', type: 'CURRENT_LIABILITY' },
  { code: '2150', name: 'Accruals', type: 'CURRENT_LIABILITY' },
  { code: '2200', name: 'GST payable', type: 'CURRENT_LIABILITY', systemKey: 'GST' },
  { code: '2300', name: 'Amounts due to investors', type: 'CURRENT_LIABILITY', note: 'Can be in a foreign currency: keep the original amount and rate' },
  { code: '2400', name: 'Amounts due to directors', type: 'CURRENT_LIABILITY' },
  { code: '2500', name: 'Loan from third party', type: 'CURRENT_LIABILITY' },
  { code: '2600', name: 'Convertible notes / SAFEs', type: 'LIABILITY', note: 'Classification depends on the terms: accountant to confirm' },
  { code: '2700', name: 'Deferred grant income', type: 'CURRENT_LIABILITY' },
  { code: '3000', name: 'Share capital', type: 'EQUITY' },
  { code: '3100', name: 'Retained earnings / (accumulated losses)', type: 'EQUITY', systemKey: 'RETAINED_EARNINGS' },
  { code: '3900', name: 'Historical adjustment', type: 'EQUITY', systemKey: 'HISTORICAL_ADJUSTMENT' },
  { code: '4000', name: 'Sales – distribution agreements', type: 'REVENUE' },
  { code: '4010', name: 'Sales – direct purchases', type: 'REVENUE' },
  { code: '4020', name: 'Services – prototyping and consulting', type: 'REVENUE' },
  { code: '4100', name: 'Grant income', type: 'OTHER_INCOME' },
  { code: '4200', name: 'Other income', type: 'OTHER_INCOME' },
  { code: '4300', name: 'Interest income', type: 'OTHER_INCOME' },
  { code: '5000', name: 'Cost of goods sold', type: 'DIRECT_COSTS' },
  { code: '5100', name: 'Logistics', type: 'DIRECT_COSTS' },
  { code: '6000', name: 'Salaries', type: 'EXPENSE' },
  { code: '6010', name: 'CPF contributions', type: 'EXPENSE' },
  { code: '6020', name: "Directors' remuneration", type: 'EXPENSE' },
  { code: '6030', name: 'Employee insurance', type: 'EXPENSE' },
  { code: '6100', name: 'Research fees', type: 'EXPENSE' },
  { code: '6200', name: 'Rent', type: 'EXPENSE' },
  { code: '6210', name: 'Utilities', type: 'EXPENSE' },
  { code: '6300', name: 'Accounting and audit', type: 'EXPENSE' },
  { code: '6310', name: 'Legal fees', type: 'EXPENSE' },
  { code: '6320', name: 'Compliance and regulatory', type: 'EXPENSE' },
  { code: '6330', name: 'Product insurance', type: 'EXPENSE' },
  { code: '6400', name: 'Marketing', type: 'EXPENSE' },
  { code: '6410', name: 'Business development', type: 'EXPENSE' },
  { code: '6420', name: 'Travel', type: 'EXPENSE' },
  { code: '6430', name: 'Transportation', type: 'EXPENSE' },
  { code: '6440', name: 'Entertainment', type: 'EXPENSE' },
  { code: '6500', name: 'Bank fees', type: 'EXPENSE' },
  { code: '6510', name: 'Software', type: 'EXPENSE' },
  { code: '6520', name: 'Office supplies', type: 'EXPENSE' },
  { code: '6530', name: 'Food and beverages', type: 'EXPENSE' },
  { code: '6600', name: 'Depreciation', type: 'DEPRECIATION' },
  { code: '7000', name: 'Realised currency gains / (losses)', type: 'OTHER_INCOME', systemKey: 'REALISED_FX' },
  { code: '7010', name: 'Unrealised currency gains / (losses)', type: 'OTHER_INCOME', systemKey: 'UNREALISED_FX' },
  { code: '7900', name: 'Rounding', type: 'EXPENSE', systemKey: 'ROUNDING' },
  { code: '7990', name: 'Suspense', type: 'CURRENT_LIABILITY', systemKey: 'SUSPENSE' },
];

export function accountClass(account: Account): AccountClass {
  return CLASS_OF[account.type];
}

export function findAccount(chart: Account[], code: string): Account | undefined {
  return chart.find((a) => a.code === code);
}
