import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { STARTER_CHART } from '../src/domain/accounts';
import { buildReversal, GENESIS_HASH, line, seal, validateJournal, verifyChain, type Journal, type JournalDraft } from '../src/domain/journal';
import { Money } from '../src/domain/money';
import { trialBalance } from '../src/domain/trial-balance';

const draft = (lines: [string, string][], date = '2026-01-15'): JournalDraft => ({
  date, narration: 'test', source: 'MANUAL', lines: lines.map(([code, amount], i) => line(i + 1, code, amount)),
});

async function post(drafts: JournalDraft[]): Promise<Journal[]> {
  const out: Journal[] = [];
  for (const [i, d] of drafts.entries()) {
    out.push(await seal(d, { id: `j${i + 1}`, number: i + 1, postedAt: '2026-01-15T00:00:00.000Z', prevHash: out.at(-1)?.hash ?? GENESIS_HASH }));
  }
  return out;
}

describe('journals', () => {
  it('accepts a balanced journal', () => {
    expect(validateJournal(draft([['1000', '500.00'], ['1100', '-500.00']]), STARTER_CHART)).toEqual([]);
  });

  it('rejects an unbalanced journal and says by how much', () => {
    const errors = validateJournal(draft([['1000', '500.00'], ['1100', '-499.99']]), STARTER_CHART);
    expect(errors.join(' ')).toMatch(/out by 0\.01/);
  });

  it('rejects unknown accounts, a single line and too many decimals', () => {
    expect(validateJournal(draft([['9999', '1.00'], ['1000', '-1.00']]), STARTER_CHART).join(' ')).toMatch(/9999/);
    expect(validateJournal(draft([['1000', '0.00']]), STARTER_CHART).join(' ')).toMatch(/at least two/);
    expect(validateJournal(draft([['1000', '1.005'], ['1100', '-1.005']]), STARTER_CHART).join(' ')).toMatch(/decimals/);
  });

  it('respects the lock date', () => {
    const errors = validateJournal(draft([['1000', '1.00'], ['1100', '-1.00']], '2025-12-31'), STARTER_CHART, '2025-12-31');
    expect(errors.join(' ')).toMatch(/locked/);
  });

  it('golden example C: a partial payment of 500.00 is Dr Bank / Cr AR', async () => {
    const [j] = await post([draft([['1000', '500.00'], ['1100', '-500.00']])]);
    const tb = trialBalance([j!], STARTER_CHART, '2026-12-31');
    expect(tb.rows.map((r) => [r.code, r.net.toString()])).toEqual([['1000', '500.00'], ['1100', '-500.00']]);
  });

  it('golden example F: a reversal is the exact mirror and nets everything to zero', async () => {
    const [original] = await post([draft([['1100', '1144.50'], ['4000', '-1050.00'], ['2200', '-94.50']])]);
    const reversal = buildReversal(original!, original!.date, 'void');
    const both = await post([original!, reversal]);
    expect(trialBalance(both, STARTER_CHART, '2026-12-31').rows).toEqual([]);
  });

  it('detects a journal edited after posting', async () => {
    const journals = await post([draft([['1000', '10.00'], ['1100', '-10.00']]), draft([['1000', '5.00'], ['1100', '-5.00']])]);
    expect((await verifyChain(journals)).ok).toBe(true);
    const tampered = structuredClone(journals);
    tampered[0]!.lines[0]!.amount = '11.00';
    expect((await verifyChain(tampered)).ok).toBe(false);
    expect((await verifyChain([journals[1]!])).problems.join(' ')).toMatch(/numbering/);
  });

  it('property: any set of balanced journals gives a balanced trial balance', () => {
    const codes = STARTER_CHART.map((a) => a.code);
    const cents = fc.integer({ min: 1, max: 10_000_000 }).map((n) => Money.of(String(n)).dividedBy('100').round().toString());
    const journalArb = fc.array(fc.tuple(fc.constantFrom(...codes), cents), { minLength: 1, maxLength: 6 }).chain((debits) =>
      fc.constantFrom(...codes).map((creditCode) => {
        const total = Money.sum(debits.map(([, a]) => Money.of(a)));
        return draft([...debits, [creditCode, total.negated().toString()]] as [string, string][]);
      }));
    fc.assert(fc.property(fc.array(journalArb, { minLength: 1, maxLength: 20 }), (drafts) => {
      const fake = drafts.map((d, i) => ({ ...d, id: `j${i}`, number: i + 1, postedAt: '', prevHash: '', hash: '' }));
      for (const d of drafts) expect(validateJournal(d, STARTER_CHART).filter((e) => !/zero amount/.test(e))).toEqual([]);
      const tb = trialBalance(fake, STARTER_CHART, '2026-12-31');
      return tb.balanced && Money.sum(tb.rows.map((r) => r.net)).isZero();
    }), { numRuns: 200 });
  });
});
