import { journalTotal, pad, verifyChain } from '../../domain/journal';
import { Money } from '../../domain/money';
import { trialBalance } from '../../domain/trial-balance';
import { crossChecks, historicalChecks, packChecks, type Check } from '../../reporting/checks';
import { fmtMoney } from '../../reporting/format';
import { mainPeriods } from '../../reporting/historical';
import { app } from '../app';
import { card, emptyState, levelIcon, page } from '../components';
import { h } from '../dom';
import { balanceLinesFor } from './ledger';

async function ledgerChecks(): Promise<Check[]> {
  const out: Check[] = [];
  const journals = app.journals;
  if (!journals.length) return out;
  const area = 'Ledger';
  const unbalanced = journals.filter((j) => !journalTotal(j).isZero());
  out.push(unbalanced.length
    ? { id: 'l-bal', area, level: 'error', title: `${unbalanced.length} journal(s) do not add up to zero`, detail: unbalanced.map((j) => `J-${pad(j.number)}`).join(', ') }
    : { id: 'l-bal', area, level: 'ok', title: `All ${journals.length} journals add up to zero`, detail: 'Debits = credits in every journal.' });
  const tb = trialBalance(journals, app.state.chart, '9999-12-31');
  out.push(tb.balanced
    ? { id: 'l-tb', area, level: 'ok', title: 'Trial balance balances', detail: `${fmtMoney(tb.totalDebit, { decimals: 2 })} on each side.` }
    : { id: 'l-tb', area, level: 'error', title: 'Trial balance does not balance', detail: `${fmtMoney(tb.totalDebit)} vs ${fmtMoney(tb.totalCredit)}` });
  const chain = await verifyChain(journals);
  out.push(chain.ok
    ? { id: 'l-chain', area, level: 'ok', title: 'Fingerprints intact', detail: 'No posted journal was changed afterwards, and numbering has no gaps.' }
    : { id: 'l-chain', area, level: 'error', title: 'A posted journal was changed or is missing', detail: chain.problems.join('\n') });

  // The opening journal still equals the balance sheet it came from.
  const opening = journals.find((j) => j.source === 'OPENING_BALANCE' && !j.reversedById);
  const set = app.state.historical;
  if (opening && set) {
    const period = mainPeriods(set).at(-1)!;
    const lines = balanceLinesFor(set, period.id);
    const assets = Money.sum(lines.filter((l) => l.role === 'asset').map((l) => Money.of(l.amount)));
    const debits = Money.sum(opening.lines.map((l) => Money.of(l.amount)).filter((x) => x.isPositive()));
    const assetCodes = new Set(app.state.chart.filter((a) => ['BANK', 'CURRENT_ASSET', 'INVENTORY', 'PREPAYMENT', 'FIXED_ASSET', 'NON_CURRENT_ASSET'].includes(a.type)).map((a) => a.code));
    const assetDebits = Money.sum(opening.lines.filter((l) => assetCodes.has(l.accountCode)).map((l) => Money.of(l.amount)));
    out.push(assetDebits.equals(assets)
      ? { id: 'l-open', area, level: 'ok', title: `Opening balances match the ${period.label} balance sheet`, detail: `Total assets ${fmtMoney(assets)}; total debits ${fmtMoney(debits)}.` }
      : { id: 'l-open', area, level: 'warn', title: `Opening assets differ from the ${period.label} balance sheet`, detail: `Ledger ${fmtMoney(assetDebits)} vs balance sheet ${fmtMoney(assets)}. Check the account mapping.` });
  }
  return out;
}

export function healthScreen(): HTMLElement {
  const { historical, pack } = app.state;
  if (!historical && !pack && !app.journals.length) {
    return page('Health check', null, emptyState('Nothing to check yet', 'Load your spreadsheets and the app will test every total it can.', { label: 'Load spreadsheets', href: '#/data' }));
  }
  const checks: Check[] = [
    ...(historical ? historicalChecks(historical) : []),
    ...(pack ? packChecks(pack) : []),
    ...(historical && pack ? crossChecks(historical, pack) : []),
  ];
  const list = h('div', { class: 'checks' });
  const render = (all: Check[]) => {
    list.replaceChildren();
    const order = { error: 0, warn: 1, info: 2, ok: 3 } as const;
    const areas = [...new Set(all.map((c) => c.area))];
    for (const area of areas) {
      const items = all.filter((c) => c.area === area).sort((a, b) => order[a.level] - order[b.level]);
      list.appendChild(card(area, h('ul', { class: 'check-list' }, items.map((c) =>
        h('li', { class: `check check-${c.level}` },
          h('span', { class: 'check-icon', 'aria-label': c.level }, levelIcon[c.level]),
          h('div', null, h('strong', null, c.title), h('p', { class: 'pre' }, c.detail)))))));
    }
  };
  render(checks);
  void ledgerChecks().then((more) => { if (more.length) render([...checks, ...more]); });

  const counts = (lvl: Check['level']) => checks.filter((c) => c.level === lvl).length;
  return page('Health check',
    [
      h('span', { class: `pill ${counts('error') ? 'pill-error' : 'pill-ok'}` }, `${counts('error')} problem${counts('error') === 1 ? '' : 's'}`),
      h('span', { class: 'pill pill-warn' }, `${counts('warn')} to check`),
      h('span', { class: 'pill pill-info' }, `${counts('info')} note${counts('info') === 1 ? '' : 's'}`),
      h('span', { class: 'pill pill-ok' }, `${counts('ok')} passed`),
    ],
    list);
}
