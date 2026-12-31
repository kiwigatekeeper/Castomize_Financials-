import { Dec, Money } from '../domain/money';

/**
 * Number formatting without floats: grouping is done on the decimal text itself.
 * Negative style is a setting: −1,000 or (1,000).
 */

export type NegativeStyle = 'minus' | 'parens';
let negativeStyle: NegativeStyle = 'parens';
export const setNegativeStyle = (s: NegativeStyle) => { negativeStyle = s; };
export const getNegativeStyle = () => negativeStyle;

function group(intPart: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function formatDecimal(d: Dec, decimals: number): string {
  const fixed = d.abs().toFixed(decimals);
  const [i, f] = fixed.split('.');
  const body = group(i!) + (f ? `.${f}` : '');
  const isNeg = d.isNegative() && !new Dec(fixed).isZero();
  if (!isNeg) return body;
  return negativeStyle === 'parens' ? `(${body})` : `−${body}`;
}

export interface MoneyFormat {
  decimals?: number | 'auto';
  symbol?: boolean;
}

export function fmtMoney(m: Money | null | undefined, opts: MoneyFormat = {}): string {
  if (!m) return '–';
  const dp = opts.decimals === undefined || opts.decimals === 'auto'
    ? (m.amount.decimalPlaces() > 0 && !m.amount.isInteger() ? 2 : 0)
    : opts.decimals;
  const text = formatDecimal(m.amount, dp);
  if (opts.symbol === false) return text;
  if (text.startsWith('(')) return `(S$${text.slice(1)}`;
  if (text.startsWith('−')) return `−S$${text.slice(1)}`;
  return `S$${text}`;
}

/** Plain number for tables: no symbol, fixed decimals. */
export function fmtNum(m: Money | null | undefined, decimals = 0): string {
  return m ? formatDecimal(m.amount, decimals) : '–';
}

export function fmtK(m: Money | null | undefined): string {
  if (!m) return '–';
  // Below a thousand, "S$0.0k" would hide what is left: the amount is shown as it is.
  if (!m.isZero() && m.amount.abs().lessThan(1000)) return fmtMoney(m);
  const k = m.amount.dividedBy(1000);
  const text = formatDecimal(k, 1);
  if (text.startsWith('(')) return `(S$${text.slice(1, -1)}k)`;
  if (text.startsWith('−')) return `−S$${text.slice(1)}k`;
  return `S$${text}k`;
}

export function fmtPct(r: Dec | string | null | undefined, decimals = 1): string {
  if (r === null || r === undefined) return 'n.m.';
  const d = typeof r === 'string' ? new Dec(r) : r;
  const text = formatDecimal(d.times(100), decimals);
  return text.startsWith('(') ? `${text.slice(0, -1)}%)` : `${text}%`;
}

export function fmtQty(q: Dec | string | null | undefined, decimals = 0): string {
  if (q === null || q === undefined || q === '') return '–';
  const d = typeof q === 'string' ? new Dec(q) : q;
  return formatDecimal(d, d.isInteger() ? 0 : decimals);
}

export function fmtMonths(d: Dec | null): string {
  return d ? `${d.toDecimalPlaces(1).toFixed(1)} months` : 'n.m.';
}

/** Symbols for the currencies an imported file can be in. The books themselves are in SGD. */
export const CURRENCIES: Record<string, string> = { SGD: 'S$', EUR: '€', USD: 'US$', GBP: '£', AUD: 'A$', MYR: 'RM ' };

/** A formatted S$ amount shown in another currency's symbol (no conversion: the figure is already in that currency). */
export function inCurrency(text: string, currency: string | undefined): string {
  if (!currency || currency === 'SGD') return text;
  return text.replace('S$', CURRENCIES[currency] ?? `${currency} `);
}
