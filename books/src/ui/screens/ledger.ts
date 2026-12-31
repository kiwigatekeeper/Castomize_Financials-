import { buildOpeningBalances, type BalanceLine } from '../../domain/opening-balances';
import { buildReversal, journalTotal, pad, validateJournal, verifyChain, type Journal } from '../../domain/journal';
import { Money } from '../../domain/money';
import type { HistoricalSet } from '../../domain/datasets';
import { trialBalance } from '../../domain/trial-balance';
import { fmtMoney, fmtNum } from '../../reporting/format';
import { mainPeriods } from '../../reporting/historical';
import { postJournal } from '../../store/db';
import { app, persist, reloadJournals } from '../app';
import { card, moneyCell, note, page, table } from '../components';
import { h, toast } from '../dom';
import { askText, confirmBox } from '../host';

/** A sensible first guess for each balance-sheet line; you can change every one. */
const GUESSES: [RegExp, string][] = [
  [/^cash/i, '1000'],
  [/trade receivable/i, '1100'],
  [/other receivable|prepayment|deposit/i, '1200'],
  [/due from shareholder/i, '1300'],
  [/plant|equipment/i, '1500'],
  [/other creditor/i, '2100'],
  [/accrual/i, '2150'],
  [/due to investor/i, '2300'],
  [/due to director/i, '2400'],
  [/loan/i, '2500'],
  [/share capital/i, '3000'],
  [/accumulated|retained/i, '3100'],
];

export function guessMapping(lines: BalanceLine[], existing: Record<string, string>): Record<string, string> {
  const out = { ...existing };
  for (const l of lines) {
    if (out[l.id]) continue;
    const hit = GUESSES.find(([re]) => re.test(l.label));
    if (hit) out[l.id] = hit[1];
  }
  return out;
}

export function balanceLinesFor(set: HistoricalSet, periodId: string): BalanceLine[] {
  return set.balanceSheet.lines
    .filter((l) => l.role)
    .map((l) => ({ id: l.id, label: l.label, role: l.role!, amount: l.values[periodId] ?? '0.00' }));
}

export function dayAfter(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

let tbDate = new Date().toISOString().slice(0, 10);

export function ledgerScreen(rerender: () => void): HTMLElement {
  const { historical, chart, settings } = app.state;
  const journals = app.journals;
  const blocks: HTMLElement[] = [];
  const opening = journals.find((j) => j.source === 'OPENING_BALANCE' && !j.reversedById);

  if (app.published && !journals.length) {
    blocks.push(note('The ledger has not been started yet.'));
  } else if (!opening && historical && !app.published) {
    const period = mainPeriods(historical).at(-1)!;
    const lines = balanceLinesFor(historical, period.id);
    app.state.openingMapping = guessMapping(lines, app.state.openingMapping);
    const date = period.endDate ? dayAfter(period.endDate) : new Date().toISOString().slice(0, 10);
    const result = buildOpeningBalances(lines, app.state.openingMapping, chart, date, `${period.label} balance sheet (${historical.sourceName})`);

    blocks.push(card(`Step 1 · Opening balances from the ${period.label} balance sheet`,
      note(`The ledger starts on ${date} with the balances at ${period.endDate ?? 'the period end'}. Check each account below, then post. Assets become debits; liabilities and equity become credits.`),
      table([
        { label: 'Balance-sheet line', value: (l: BalanceLine) => l.label },
        { label: 'Side', value: (l) => (l.role === 'asset' ? 'Asset' : l.role === 'liability' ? 'Liability' : 'Equity') },
        { label: 'Amount', numeric: true, value: (l) => moneyCell(Money.of(l.amount)) },
        {
          label: 'Account in the ledger', value: (l) => h('select', {
            'aria-label': `Account for ${l.label}`,
            onchange: async (e: Event) => { app.state.openingMapping[l.id] = (e.target as HTMLSelectElement).value; await persist(); rerender(); },
          },
            h('option', { value: '' }, '— choose —'),
            chart.map((a) => h('option', { value: a.code, selected: app.state.openingMapping[l.id] === a.code }, `${a.code} · ${a.name}`))),
        },
      ], lines.filter((l) => !Money.of(l.amount).isZero())),
      result.warnings.map((w) => note(w, 'warn')),
      result.errors.map((e) => note(e, 'warn')),
      /plant|equipment/i.test(lines.map((l) => l.label).join(' '))
        ? note('Plant and equipment comes in at its net book value. To split cost and accumulated depreciation, you will need the fixed asset register.')
        : null,
      /receivable/i.test(lines.map((l) => l.label).join(' '))
        ? note('Trade receivables go to Accounts receivable. When the invoices module arrives, enter the unpaid invoice(s) behind this balance so the customer list matches the ledger.')
        : null,
      /investor/i.test(lines.map((l) => l.label).join(' '))
        ? note('Amounts due to investors are USD-denominated in the source. They come in at the S$ amount of the balance sheet; the USD amount and exchange rate are needed to revalue them later.')
        : null,
      h('button', {
        class: 'button primary', disabled: !result.draft,
        onclick: async () => {
          if (!result.draft) return;
          const errors = validateJournal(result.draft, chart, settings.lockDate ?? undefined);
          if (errors.length) { toast(errors[0]!, 'error'); return; }
          if (!(await confirmBox(`Post opening balances dated ${date}? Posted journals cannot be edited, only reversed.`))) return;
          const j = await postJournal(result.draft);
          await persist({ kind: 'post', summary: `Posted J-${pad(j.number)}: ${j.narration}` });
          await reloadJournals();
          toast(`Posted J-${pad(j.number)}`);
          rerender();
        },
      }, 'Post opening balances')));
  } else if (!historical && !journals.length) {
    blocks.push(note('The ledger starts from the last balance sheet, so it needs the financial statements first.'));
  }

  if (journals.length) {
    blocks.push(card('Journals',
      table([
        { label: 'No.', value: (j: Journal) => `J-${pad(j.number)}` },
        { label: 'Date', value: (j) => j.date },
        { label: 'Narration', value: (j) => j.narration },
        { label: 'Debits', numeric: true, value: (j) => fmtNum(Money.sum(j.lines.map((l) => Money.of(l.amount)).filter((x) => x.isPositive())), 2) },
        { label: 'Balanced', value: (j) => (journalTotal(j).isZero() ? '✓' : `✕ out by ${fmtMoney(journalTotal(j))}`) },
        {
          label: '', value: (j) => j.reversedById ? h('span', { class: 'muted' }, 'reversed')
            : j.source === 'REVERSAL' ? h('span', { class: 'muted' }, 'reversal')
            : h('button', {
                class: 'button small ghost',
                onclick: async () => {
                  const reason = await askText(`Why reverse J-${pad(j.number)}? (kept in the journal)`);
                  if (!reason) return;
                  const draft = buildReversal(j, j.date, reason);
                  const errors = validateJournal(draft, chart, settings.lockDate ?? undefined);
                  if (errors.length) { toast(errors[0]!, 'error'); return; }
                  const r = await postJournal(draft, j);
                  await persist({ kind: 'reverse', summary: `Reversed J-${pad(j.number)} with J-${pad(r.number)}: ${reason}` });
                  await reloadJournals();
                  rerender();
                },
              }, 'Reverse'),
        },
      ], journals),
      h('details', null, h('summary', null, 'Show journal lines'),
        journals.map((j) => h('div', { class: 'journal' },
          h('h3', null, `J-${pad(j.number)} · ${j.date} · ${j.narration}`),
          table([
            { label: 'Account', value: (l: Journal['lines'][number]) => `${l.accountCode} · ${chart.find((a) => a.code === l.accountCode)?.name ?? '?'}` },
            { label: 'Description', value: (l) => l.description },
            { label: 'Debit', numeric: true, value: (l) => (Money.of(l.amount).isPositive() ? fmtNum(Money.of(l.amount), 2) : '') },
            { label: 'Credit', numeric: true, value: (l) => (Money.of(l.amount).isNegative() ? fmtNum(Money.of(l.amount).negated(), 2) : '') },
          ], j.lines),
          h('p', { class: 'muted mono' }, `Fingerprint ${j.hash.slice(0, 16)}…`))))));

    const tb = trialBalance(journals, chart, tbDate);
    const chain = h('span', { class: 'muted' }, 'checking fingerprints…');
    void verifyChain(journals).then((r) => {
      chain.textContent = r.ok ? '✓ Fingerprints intact: nothing was changed after posting.' : `✕ ${r.problems.join(' ')}`;
      chain.className = r.ok ? 'ok-text' : 'error-text';
    });
    blocks.push(card('Trial balance',
      h('label', { class: 'inline', 'data-keep': '' }, 'As at ', h('input', { type: 'date', value: tbDate, onchange: (e: Event) => { tbDate = (e.target as HTMLInputElement).value; rerender(); } })),
      table([
        { label: 'Code', value: (r: (typeof tb.rows)[number]) => r.code },
        { label: 'Account', value: (r) => r.name },
        { label: 'Debit', numeric: true, value: (r) => (r.debit.isZero() ? '' : fmtNum(r.debit, 2)) },
        { label: 'Credit', numeric: true, value: (r) => (r.credit.isZero() ? '' : fmtNum(r.credit, 2)) },
      ], tb.rows),
      h('p', { class: tb.balanced ? 'ok-text' : 'error-text' },
        tb.balanced ? `✓ Debits ${fmtMoney(tb.totalDebit, { decimals: 2 })} = credits ${fmtMoney(tb.totalCredit, { decimals: 2 })}` : `✕ Debits ${fmtMoney(tb.totalDebit, { decimals: 2 })} ≠ credits ${fmtMoney(tb.totalCredit, { decimals: 2 })}`),
      chain));
  }

  if (!app.published) blocks.push(card('What comes next',
    h('p', null, 'After the opening balances, the ledger grows from your documents: bank statements, bills, receipts, your sales invoices and funding papers. Those screens are the next build phases (see docs/ROADMAP.md).')));

  return page('Ledger', null, ...blocks);
}
