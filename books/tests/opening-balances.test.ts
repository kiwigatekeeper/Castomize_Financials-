import { describe, expect, it } from 'vitest';
import { STARTER_CHART } from '../src/domain/accounts';
import { validateJournal } from '../src/domain/journal';
import { buildOpeningBalances, type BalanceLine } from '../src/domain/opening-balances';

// Made-up figures: an imaginary company with an equity deficit.
const lines: BalanceLine[] = [
  { id: 'cash', label: 'Cash', role: 'asset', amount: '1000.00' },
  { id: 'ppe', label: 'Equipment', role: 'asset', amount: '5000.00' },
  { id: 'loan', label: 'Loan', role: 'liability', amount: '9000.00' },
  { id: 'cap', label: 'Share capital', role: 'equity', amount: '100.00' },
  { id: 'losses', label: 'Accumulated losses', role: 'equity', amount: '-3100.00' },
];
const mapping = { cash: '1000', ppe: '1500', loan: '2500', cap: '3000', losses: '3100' };

describe('opening balances', () => {
  it('turns a balance sheet into a balanced journal (assets Dr, liabilities and equity Cr)', () => {
    const r = buildOpeningBalances(lines, mapping, STARTER_CHART, '2026-01-01', 'test');
    expect(r.errors).toEqual([]);
    expect(r.draft!.lines.map((l) => [l.accountCode, l.amount])).toEqual([
      ['1000', '1000.00'], ['1500', '5000.00'], ['2500', '-9000.00'], ['3000', '-100.00'], ['3100', '3100.00'],
    ]);
    expect(validateJournal(r.draft!, STARTER_CHART)).toEqual([]);
  });

  it('sends any gap to Historical Adjustment, with a warning', () => {
    const off = lines.map((l) => (l.id === 'cash' ? { ...l, amount: '1000.50' } : l));
    const r = buildOpeningBalances(off, mapping, STARTER_CHART, '2026-01-01', 'test');
    expect(r.warnings.join(' ')).toMatch(/out by 0\.50/);
    expect(r.draft!.lines.at(-1)).toMatchObject({ accountCode: '3900', amount: '-0.50' });
  });

  it('refuses to post while a line has no account', () => {
    const r = buildOpeningBalances(lines, { ...mapping, loan: '' }, STARTER_CHART, '2026-01-01', 'test');
    expect(r.draft).toBeNull();
    expect(r.errors.join(' ')).toMatch(/Loan/);
  });
});
