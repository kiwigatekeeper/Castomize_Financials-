import { describe, expect, it } from 'vitest';
import { Money } from '../src/domain/money';
import { fmtMoney, fmtPct, setNegativeStyle } from '../src/reporting/format';

describe('Money', () => {
  it('splits 100.00 three ways as 33.34 / 33.33 / 33.33 (largest remainder)', () => {
    expect(Money.of('100.00').allocate(['1', '1', '1']).map(String)).toEqual(['33.34', '33.33', '33.33']);
  });

  it('always allocates back to the exact total', () => {
    const parts = Money.of('-1000.01').allocate(['3', '7', '11']);
    expect(Money.sum(parts).toString()).toBe('-1000.01');
  });

  it('respects currency minor units: JPY 0 decimals, KWD 3 decimals', () => {
    expect(Money.of('1234.5', 'JPY').round().toString()).toBe('1235');
    expect(Money.of('1.2345', 'KWD').round().toString()).toBe('1.235');
  });

  it('cleans Excel float noise at the import boundary', () => {
    expect(Money.fromSpreadsheet(193564.77000000002).toString()).toBe('193564.77');
    expect(Money.fromSpreadsheet(0.1 + 0.2).toString()).toBe('0.30');
  });

  it('never mixes currencies', () => {
    expect(() => Money.of('1', 'SGD').plus(Money.of('1', 'USD'))).toThrow(/Currency mismatch/);
  });

  it('refuses anything that is not plain decimal text', () => {
    expect(() => Money.of('1e3')).toThrow();
    expect(() => Money.of('12,5')).toThrow();
  });

  it('golden example A: 10 × 100.00 + 1 × 50.00 at 9% tax exclusive', () => {
    const subtotal = Money.of('100.00').times('10').plus(Money.of('50.00'));
    const tax = subtotal.times('9').dividedBy('100').round();
    expect([subtotal.toString(), tax.toString(), subtotal.plus(tax).toString()]).toEqual(['1050.00', '94.50', '1144.50']);
  });

  it('golden example B: 109.00 tax inclusive at 9% is 100.00 net + 9.00 tax', () => {
    const gross = Money.of('109.00');
    const tax = gross.times('9').dividedBy('109').round();
    expect([gross.minus(tax).toString(), tax.toString()]).toEqual(['100.00', '9.00']);
  });

  it('formats negatives as a setting', () => {
    setNegativeStyle('parens');
    expect(fmtMoney(Money.of('-1234.5'), { decimals: 2 })).toBe('(S$1,234.50)');
    expect(fmtPct('-0.226')).toBe('(22.6%)');
    setNegativeStyle('minus');
    expect(fmtMoney(Money.of('-1234.5'), { decimals: 0 })).toBe('−S$1,235');
    setNegativeStyle('parens');
  });
});
