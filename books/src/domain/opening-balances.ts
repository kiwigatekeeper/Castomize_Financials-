import { Money } from './money';
import type { Account } from './accounts';
import { findAccount } from './accounts';
import { line, type JournalDraft } from './journal';

/**
 * Conversion (opening) balances, build spec 8.8 and 7:
 * every balance-sheet line becomes one journal line on its mapped account.
 * Assets are debits; liabilities and equity are credits. If the balance sheet
 * does not balance, the gap goes to Historical Adjustment with a warning.
 */

export type BalanceRole = 'asset' | 'liability' | 'equity';

export interface BalanceLine {
  id: string;
  label: string;
  role: BalanceRole;
  amount: string; // as shown on the balance sheet (equity deficits are negative)
}

export interface OpeningResult {
  draft: JournalDraft | null;
  errors: string[];
  warnings: string[];
}

export function buildOpeningBalances(
  lines: BalanceLine[],
  mapping: Record<string, string>, // balance line id -> account code
  chart: Account[],
  date: string,
  sourceRef: string,
): OpeningResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const out = [];
  let n = 1;

  for (const bl of lines) {
    const amount = Money.of(bl.amount);
    if (amount.isZero()) continue;
    const code = mapping[bl.id];
    if (!code) {
      errors.push(`"${bl.label}" has no account yet. Pick one in the mapping table.`);
      continue;
    }
    if (!findAccount(chart, code)) {
      errors.push(`"${bl.label}" points to account ${code}, which does not exist.`);
      continue;
    }
    // Why: an asset balance is a debit; a liability or equity balance is a credit.
    const signed = bl.role === 'asset' ? amount : amount.negated();
    out.push(line(n++, code, signed.toString(), bl.label));
  }

  const gap = Money.sum(out.map((l) => Money.of(l.amount)));
  if (!gap.isZero()) {
    const adj = chart.find((a) => a.systemKey === 'HISTORICAL_ADJUSTMENT');
    if (!adj) {
      errors.push('The balance sheet does not balance and there is no Historical Adjustment account.');
    } else {
      out.push(line(n++, adj.code, gap.negated().toString(), 'Balancing difference'));
      warnings.push(`The balance sheet is out by ${gap.abs().toString()}. That gap went to Historical Adjustment: please investigate it.`);
    }
  }

  if (errors.length) return { draft: null, errors, warnings };
  return {
    draft: { date, narration: `Opening balances from ${sourceRef}`, source: 'OPENING_BALANCE', sourceRef, lines: out },
    errors,
    warnings,
  };
}
