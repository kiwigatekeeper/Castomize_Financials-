import DecimalBase from 'decimal.js';

/**
 * Money rules (see docs/ACCOUNTING_RULES.md):
 * - Amounts are never JavaScript floats. Inside the app they are Decimal values,
 *   in storage and backups they are strings such as "1090.00".
 * - Rounding goes to the currency's minor units (ISO 4217): 2 for SGD/USD/EUR,
 *   0 for JPY/KRW, 3 for KWD/BHD. Default mode is ROUND_HALF_UP.
 * - The only place a float may enter is the Excel import boundary (fromSpreadsheet),
 *   because .xlsx files store numbers as binary floating point.
 */

// A private Decimal "clone" so no other library can change our precision or rounding.
export const Dec = DecimalBase.clone({ precision: 40, rounding: DecimalBase.ROUND_HALF_UP });
export type Dec = InstanceType<typeof Dec>;

export type RoundingMode = 'HALF_UP' | 'HALF_EVEN' | 'UP' | 'DOWN';
const ROUNDING: Record<RoundingMode, DecimalBase.Rounding> = {
  HALF_UP: DecimalBase.ROUND_HALF_UP,
  HALF_EVEN: DecimalBase.ROUND_HALF_EVEN,
  UP: DecimalBase.ROUND_UP,
  DOWN: DecimalBase.ROUND_DOWN,
};

export const MINOR_UNITS: Record<string, number> = {
  SGD: 2, USD: 2, EUR: 2, GBP: 2, AUD: 2, CHF: 2, THB: 2, INR: 2, MYR: 2,
  JPY: 0, KRW: 0, VND: 0,
  KWD: 3, BHD: 3,
};

export function minorUnits(currency: string): number {
  return MINOR_UNITS[currency] ?? 2;
}

const DECIMAL_TEXT = /^-?\d+(\.\d+)?$/;

/** Parses a decimal string. Throws on anything that is not a plain decimal. */
export function dec(value: string | Dec): Dec {
  if (value instanceof Dec) return value;
  const text = value.trim();
  if (!DECIMAL_TEXT.test(text)) throw new Error(`Not a decimal amount: "${value}"`);
  return new Dec(text);
}

export function isDecimalText(value: unknown): value is string {
  return typeof value === 'string' && DECIMAL_TEXT.test(value.trim());
}

export class Money {
  private constructor(
    readonly amount: Dec,
    readonly currency: string,
  ) {}

  static of(value: string | Dec, currency = 'SGD'): Money {
    return new Money(dec(value), currency);
  }

  static zero(currency = 'SGD'): Money {
    return new Money(new Dec(0), currency);
  }

  /**
   * The Excel boundary. Excel keeps 15 significant digits, so 193564.77000000002
   * is really 193564.77. We read it back at 15 digits, then round to the cent.
   */
  static fromSpreadsheet(value: number, currency = 'SGD'): Money {
    if (!Number.isFinite(value)) throw new Error(`Not a finite number: ${value}`);
    const exact = new Dec(value.toPrecision(15));
    return new Money(exact, currency).round();
  }

  static sum(items: Money[], currency = 'SGD'): Money {
    return items.reduce((total, m) => total.plus(m), Money.zero(currency));
  }

  private same(other: Money): void {
    if (other.currency !== this.currency) {
      throw new Error(`Currency mismatch: ${this.currency} vs ${other.currency}`);
    }
  }

  plus(other: Money): Money {
    this.same(other);
    return new Money(this.amount.plus(other.amount), this.currency);
  }

  minus(other: Money): Money {
    this.same(other);
    return new Money(this.amount.minus(other.amount), this.currency);
  }

  /** Multiply by a factor given as decimal text ("0.62") or Decimal. Not rounded. */
  times(factor: string | Dec): Money {
    return new Money(this.amount.times(dec(factor)), this.currency);
  }

  /** Divide by a factor given as decimal text or Decimal. Not rounded. */
  dividedBy(divisor: string | Dec): Money {
    const d = dec(divisor);
    if (d.isZero()) throw new Error('Division by zero');
    return new Money(this.amount.dividedBy(d), this.currency);
  }

  negated(): Money {
    return new Money(this.amount.negated(), this.currency);
  }

  abs(): Money {
    return new Money(this.amount.abs(), this.currency);
  }

  round(mode: RoundingMode = 'HALF_UP'): Money {
    const dp = minorUnits(this.currency);
    return new Money(this.amount.toDecimalPlaces(dp, ROUNDING[mode]), this.currency);
  }

  isZero(): boolean {
    return this.amount.isZero();
  }

  isNegative(): boolean {
    return this.amount.isNegative() && !this.amount.isZero();
  }

  isPositive(): boolean {
    return this.amount.isPositive() && !this.amount.isZero();
  }

  compare(other: Money): number {
    this.same(other);
    return this.amount.comparedTo(other.amount);
  }

  equals(other: Money): boolean {
    return this.currency === other.currency && this.amount.equals(other.amount);
  }

  /** max(this, other) */
  max(other: Money): Money {
    return this.compare(other) >= 0 ? this : other;
  }

  /**
   * Splits an amount by ratios using the largest-remainder method, so the parts
   * always add back to the original to the cent: 100.00 ÷ 3 = 33.34 / 33.33 / 33.33.
   */
  allocate(ratios: (string | Dec)[]): Money[] {
    if (ratios.length === 0) throw new Error('allocate needs at least one ratio');
    const weights = ratios.map((r) => dec(r));
    if (weights.some((w) => w.isNegative())) throw new Error('Ratios must not be negative');
    const totalWeight = weights.reduce((a, b) => a.plus(b), new Dec(0));
    if (totalWeight.isZero()) throw new Error('Ratios must not all be zero');

    const dp = minorUnits(this.currency);
    const scale = new Dec(10).pow(dp);
    const totalMinor = this.round().amount.times(scale); // an exact integer
    const sign = totalMinor.isNegative() ? -1 : 1;
    const absTotal = totalMinor.abs();

    const exact = weights.map((w) => absTotal.times(w).dividedBy(totalWeight));
    const floors = exact.map((x) => x.floor());
    let leftover = absTotal.minus(floors.reduce((a, b) => a.plus(b), new Dec(0))).toNumber();
    // Biggest remainders get the extra cents; ties go to the earliest part.
    const order = exact
      .map((x, i) => ({ i, rem: x.minus(floors[i]!) }))
      .sort((a, b) => b.rem.comparedTo(a.rem) || a.i - b.i);
    const parts = floors.slice();
    for (const { i } of order) {
      if (leftover <= 0) break;
      parts[i] = parts[i]!.plus(1);
      leftover -= 1;
    }
    return parts.map((p) => new Money(p.times(sign).dividedBy(scale), this.currency));
  }

  /** Fixed-point text with the currency's decimals, e.g. "1090.00". */
  toString(): string {
    return this.amount.toFixed(minorUnits(this.currency));
  }

  toJSON(): string {
    return this.toString();
  }
}

/** a ÷ b as a Decimal, or null when b is zero (shown as "n.m." on screen). */
export function ratio(a: Money, b: Money): Dec | null {
  if (b.isZero()) return null;
  return a.amount.dividedBy(b.amount);
}

export const m = (value: string | null | undefined, currency = 'SGD'): Money =>
  value == null || value === '' ? Money.zero(currency) : Money.of(value, currency);
