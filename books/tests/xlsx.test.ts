import { describe, expect, it } from 'vitest';
import { getSheet, readXlsx } from '../src/import/xlsx';
import { makeXlsx } from './fixtures/make-xlsx';

describe('xlsx reader', () => {
  it('reads shared strings, numbers, booleans, errors, formulas and escaped text', () => {
    const wb = readXlsx(makeXlsx({
      'P&L': { A1: 'Revenue & <grants>', B1: 1234.5, C1: true, D1: { error: '#N/A' }, E1: { f: 'B1*2', v: 2469 } },
    }));
    const s = getSheet(wb, 'P&L')!;
    expect(s.values.get('A1')).toBe('Revenue & <grants>');
    expect(s.values.get('B1')).toBe(1234.5);
    expect(s.values.get('C1')).toBe(true);
    expect(s.values.get('D1')).toEqual({ error: '#N/A' });
    expect(s.values.get('E1')).toBe(2469);
    expect(s.formulas.get('E1')).toBe('B1*2');
  });

  it('refuses a file that is not a workbook', () => {
    expect(() => readXlsx(new TextEncoder().encode('hello'))).toThrow(/not a readable/);
  });
});
