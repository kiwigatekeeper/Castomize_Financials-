import { Money } from '../domain/money';
import { parseAmount } from './any';

/** Whether the lines of a statement lead to the balances printed on it, in words for the person. */
export interface BalanceCheckText { ok: boolean; text: string }

const shown = (m: Money) => Number(m.toString()).toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const zero = Money.of('0');

/**
 * Follows the money down a statement. With an opening and a closing balance, all
 * the lines must lead from one to the other; with only a running balance, each
 * line must lead to the next. A card counts the other way round: what is spent
 * adds to what is owed. Undefined when nothing is printed to check against.
 */
export function checkBalance(t: { rows: string[][]; columns: string[]; opening: string | null; closing: string | null }, kind: 'account' | 'card' | 'either' = 'either'): BalanceCheckText | undefined {
  const [date, moneyIn, moneyOut, balance] = ['Date', 'Money in', 'Money out', 'Balance'].map((c) => t.columns.indexOf(c)) as [number, number, number, number];
  const amount = (r: string[], c: number) => { const v = parseAmount(r[c] ?? ''); return v ? Money.of(v) : null; };
  const change = (r: string[]) => (amount(r, moneyIn) ?? zero).minus(amount(r, moneyOut) ?? zero);
  const signs: (1 | -1)[] = kind === 'account' ? [1] : kind === 'card' ? [-1] : [1, -1];

  if (t.opening && t.closing) {
    const opening = Money.of(t.opening);
    const closing = Money.of(t.closing);
    const runs = signs.map((sign) => {
      let total = opening;
      let wrong: string | null = null;
      for (const r of t.rows) {
        total = sign === 1 ? total.plus(change(r)) : total.minus(change(r));
        const printed = amount(r, balance);
        if (!wrong && printed && !printed.minus(total).isZero()) wrong = r[date] || null;
      }
      return { total, wrong, off: total.minus(closing).abs() };
    }).sort((a, b) => a.off.compare(b.off));
    const best = runs[0]!;
    if (best.off.isZero()) return { ok: true, text: `The lines add up from the opening balance (${shown(opening)}) to the closing balance (${shown(closing)}) printed on the statement.` };
    return {
      ok: false,
      text: `The lines do not add up to the closing balance printed on the statement: they give ${shown(best.total)}, it says ${shown(closing)}, a difference of ${shown(best.off)}. A line may be missing or misread.${best.wrong ? ` The first balance that does not follow is on ${best.wrong}: start looking there.` : ''}`,
    };
  }

  const first = t.rows.findIndex((r) => amount(r, balance));
  if (first === -1) return undefined;
  // Newest first or oldest first, whichever follows best.
  const runs = signs.flatMap((sign) => [t.rows, [...t.rows].reverse()].map((rows) => {
    let running: Money | null = t.opening && rows === t.rows ? Money.of(t.opening) : null;
    let checked = 0;
    const breaks: string[] = [];
    for (const r of rows) {
      if (running) running = sign === 1 ? running.plus(change(r)) : running.minus(change(r));
      const printed = amount(r, balance);
      if (!printed) continue;
      if (running) { checked++; if (!running.equals(printed)) breaks.push(r[date]!); }
      running = printed;
    }
    return { checked, breaks };
  })).sort((a, b) => a.breaks.length - b.breaks.length);
  const best = runs[0]!;
  if (!best.checked) return undefined;
  return best.breaks.length
    ? { ok: false, text: `The running balance does not follow the amounts at ${best.breaks.length} of ${best.checked} places (first on ${best.breaks[0]}). A line may be missing or misread: compare with the original from there.` }
    : { ok: true, text: `The running balance printed on the statement follows the amounts from line to line (${best.checked} checked).` };
}
