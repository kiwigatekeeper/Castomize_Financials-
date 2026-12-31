import { Money } from '../domain/money';
import type { HistoricalSet, ManagementPack } from '../domain/datasets';
import { balanceSheet, cashFlow, incomeStatement, mainPeriods, priorPeriod } from './historical';
import { latestCashMonth, monthLabel, projectedAmounts, summarise, ytdAmounts, ytdLabel } from './management';
import { fmtMoney, fmtPct, fmtQty } from './format';

/**
 * The health check: everything the app can verify on its own. Nothing here
 * changes the data; it only reports. "error" means numbers do not add up,
 * "warn" means two figures disagree or something is missing, "info" explains a method.
 */

export type Level = 'ok' | 'info' | 'warn' | 'error';

export interface Check {
  id: string;
  area: string;
  level: Level;
  title: string;
  detail: string;
}

const AREA_H = 'Historical statements';
const AREA_P = 'This year’s management pack';
const AREA_X = 'Across both files';

const money = (v: string | null | undefined) => (v == null ? null : Money.of(v));

export function historicalChecks(set: HistoricalSet): Check[] {
  const out: Check[] = [];
  const label = (pid: string) => {
    const p = set.periods.find((x) => x.id === pid)!;
    return `${p.label} (${p.basis})`;
  };

  // 1. Detailed P&L adds up to the filed profit.
  for (const p of set.periods) {
    const sum = Money.sum(set.detail.map((d) => money(d.values[p.id]) ?? Money.zero()));
    const filed = money(set.filedPbt[p.id]);
    if (!filed) continue;
    out.push(sum.equals(filed)
      ? { id: `h-detail-${p.id}`, area: AREA_H, level: 'ok', title: `${label(p.id)}: detailed P&L adds up to the filed result`, detail: `Both show ${fmtMoney(sum)}.` }
      : { id: `h-detail-${p.id}`, area: AREA_H, level: 'error', title: `${label(p.id)}: detailed P&L does not add up to the filed result`, detail: `Lines add up to ${fmtMoney(sum)}; the filed figure is ${fmtMoney(filed)}.` });
  }

  // 2. Our rebuilt income statement matches the workbook's.
  const is = incomeStatement(set);
  const isDiffs: string[] = [];
  for (const row of is) {
    if (!row.stated) continue;
    for (const p of set.periods) {
      const mine = row.values[p.id];
      const theirs = money(row.stated[p.id]);
      if (mine && theirs && !mine.equals(theirs)) isDiffs.push(`${row.label}, ${label(p.id)}: rebuilt ${fmtMoney(mine)} vs printed ${fmtMoney(theirs)}`);
    }
  }
  out.push(isDiffs.length
    ? { id: 'h-is', area: AREA_H, level: 'error', title: 'Income statement totals differ from the printed ones', detail: isDiffs.join('\n') }
    : { id: 'h-is', area: AREA_H, level: 'ok', title: 'Income statement rebuilt from the detailed P&L matches the printed totals', detail: 'Every subtotal, every period.' });

  // 3. Balance sheet balances, and our totals match.
  const bs = balanceSheet(set);
  for (const p of set.periods) {
    const gap = bs.gap[p.id]!;
    out.push(gap.isZero()
      ? { id: `h-bs-${p.id}`, area: AREA_H, level: 'ok', title: `${label(p.id)}: balance sheet balances`, detail: 'Assets = liabilities + equity.' }
      : { id: `h-bs-${p.id}`, area: AREA_H, level: 'error', title: `${label(p.id)}: balance sheet is out by ${fmtMoney(gap)}`, detail: 'Assets do not equal liabilities + equity.' });
  }
  const bsDiffs: string[] = [];
  for (const row of bs.rows) {
    if (!row.stated) continue;
    for (const p of set.periods) {
      const mine = row.values[p.id];
      const theirs = money(row.stated[p.id]);
      if (mine && theirs && !mine.equals(theirs)) bsDiffs.push(`${row.label}, ${label(p.id)}: rebuilt ${fmtMoney(mine)} vs printed ${fmtMoney(theirs)}`);
    }
  }
  if (bsDiffs.length) out.push({ id: 'h-bs-totals', area: AREA_H, level: 'error', title: 'Balance sheet totals differ from the printed ones', detail: bsDiffs.join('\n') });

  // 4. Cash flow ties to the balance sheet, and opening cash to last year's closing cash.
  const cf = cashFlow(set);
  for (const p of set.periods) {
    const derived = cf.closingDerived[p.id]!;
    const bsCash = cf.closingPerBalanceSheet[p.id];
    if (!bsCash) continue;
    const diff = derived.minus(bsCash);
    if (diff.isZero()) {
      out.push({ id: `h-cf-${p.id}`, area: AREA_H, level: 'ok', title: `${label(p.id)}: cash flow ends at the balance-sheet cash`, detail: `${fmtMoney(bsCash)}.` });
    } else {
      const small = diff.abs().compare(Money.of('1.00')) <= 0;
      out.push({
        id: `h-cf-${p.id}`, area: AREA_H, level: small ? 'warn' : 'error',
        title: `${label(p.id)}: cash flow is ${fmtMoney(diff.abs())} away from the balance-sheet cash`,
        detail: `Opening cash + net change = ${fmtMoney(derived)}; balance sheet shows ${fmtMoney(bsCash)}.${small ? ' A difference this small is usually rounding in the source.' : ''}`,
      });
    }
    const prior = priorPeriod(set, p);
    const opening = cf.opening[p.id];
    if (prior && opening) {
      const priorCash = cf.closingPerBalanceSheet[prior.id];
      if (priorCash && !priorCash.equals(opening)) {
        out.push({ id: `h-open-${p.id}`, area: AREA_H, level: 'warn', title: `${label(p.id)}: opening cash differs from ${label(prior.id)} closing cash`, detail: `${fmtMoney(opening)} vs ${fmtMoney(priorCash)}.` });
      }
    }
  }

  // 5. Accumulated losses move by exactly the year's result.
  const reserve = set.balanceSheet.lines.find((l) => l.role === 'equity' && /accumulated|retained/i.test(l.label));
  const net = is.find((r) => r.id === 'net-income-loss')!;
  if (reserve) {
    for (const p of set.periods) {
      const prior = priorPeriod(set, p);
      if (!prior) continue;
      const open = money(reserve.values[prior.id]);
      const close = money(reserve.values[p.id]);
      const result = net.values[p.id];
      if (!open || !close || !result) continue;
      const unexplained = close.minus(open).minus(result);
      if (!unexplained.isZero()) {
        const flagged = set.flags.filter((f) => f.amount && Money.of(f.amount).abs().equals(unexplained.abs())).map((f) => f.code);
        out.push({
          id: `h-reserve-${p.id}`, area: AREA_H, level: flagged.length ? 'info' : 'warn',
          title: `${label(p.id)}: ${fmtMoney(unexplained.abs())} of the change in "${reserve.label}" is not the year's result`,
          detail: `Opening ${fmtMoney(open)} + result ${fmtMoney(result)} would give ${fmtMoney(open.plus(result))}, but the balance sheet shows ${fmtMoney(close)}.${flagged.length ? ` See note ${flagged.join(', ')} on the filed accounts.` : ' Look for a prior-period adjustment.'}`,
        });
      }
    }
  }

  // 6. Receivables that never move.
  const periods = mainPeriods(set);
  for (const l of set.balanceSheet.lines.filter((x) => /receivable/i.test(x.label) && x.role === 'asset')) {
    for (let i = 1; i < periods.length; i++) {
      const a = money(l.values[periods[i - 1]!.id]);
      const b = money(l.values[periods[i]!.id]);
      if (a && b && !a.isZero() && a.equals(b)) {
        out.push({
          id: `h-stuck-${l.id}-${i}`, area: AREA_H, level: 'info',
          title: `${l.label} stayed at ${fmtMoney(b)} from ${periods[i - 1]!.label} to ${periods[i]!.label}`,
          detail: 'Worth checking whether this amount has been collected, or whether it should be written off.',
        });
      }
    }
  }

  if (set.flags.length) {
    out.push({ id: 'h-flags', area: AREA_H, level: 'info', title: `${set.flags.length} note${set.flags.length === 1 ? '' : 's'} on the filed accounts`, detail: set.flags.map((f) => `${f.code} – ${f.title}`).join('\n') });
  }
  for (const w of set.warnings) out.push({ id: `h-import-${w}`, area: AREA_H, level: 'warn', title: 'Import note', detail: w });
  return out;
}

export function packChecks(pack: ManagementPack): Check[] {
  const out: Check[] = [];
  const ytd = summarise(pack, ytdAmounts(pack));
  const proj = summarise(pack, projectedAmounts(pack));

  const compare = (id: string, what: string, mine: Money, stated: string | null) => {
    if (stated === null) return;
    const theirs = Money.of(stated);
    out.push(mine.equals(theirs)
      ? { id, area: AREA_P, level: 'ok', title: `${what}: the lines add up to the workbook total`, detail: `${fmtMoney(mine)}.` }
      : { id, area: AREA_P, level: 'error', title: `${what}: the lines do not add up to the workbook total`, detail: `Lines add up to ${fmtMoney(mine)}; the workbook shows ${fmtMoney(theirs)}.` });
  };
  compare('p-ytd-rev', `${ytdLabel(pack)} revenue`, ytd.totalRevenue, pack.stated.ytdRevenue);
  compare('p-ytd-cost', `${ytdLabel(pack)} costs`, ytd.totalCosts, pack.stated.ytdCosts);
  compare('p-ytd-res', `${ytdLabel(pack)} result`, ytd.result, pack.stated.ytdResult);
  compare('p-proj-rev', 'Projected revenue', proj.totalRevenue, pack.stated.projRevenue);
  compare('p-proj-cost', 'Projected costs', proj.totalCosts, pack.stated.projCosts);
  compare('p-proj-res', 'Projected result', proj.result, pack.stated.projResult);

  if (!pack.ytdMonths) out.push({ id: 'p-months', area: AREA_P, level: 'error', title: 'Number of YTD months is missing', detail: 'Monthly averages, burn and runway cannot be worked out.' });

  // Two different figures for the same KPI.
  for (const k of pack.kpis.filter((x) => !x.derived)) {
    const monthsWith = pack.months.filter((m) => m.kpis[k.id] != null);
    if (k.kind === 'stock') {
      const latest = monthsWith.at(-1);
      if (latest && k.ytdActual !== null && latest.kpis[k.id] !== k.ytdActual) {
        out.push({
          id: `p-kpi-${k.id}`, area: AREA_P, level: 'warn',
          title: `"${k.label}" has two different values`,
          detail: `${fmtQty(k.ytdActual)} on Inputs (end of ${ytdLabel(pack)}) and ${fmtQty(latest.kpis[k.id]!)} in ${monthLabel(latest.month)}. If both appear in an investor pack, say which date each one is from.`,
        });
      }
    } else if (k.ytdActual === null && monthsWith.length) {
      out.push({
        id: `p-kpi-${k.id}`, area: AREA_P, level: 'warn',
        title: `"${k.label}" has no figure for ${ytdLabel(pack)}`,
        detail: `Only ${monthsWith.map((m) => monthLabel(m.month)).join(', ')} is filled in, so a total for the year would only cover those months.`,
      });
    }
  }

  if (pack.cashEndOfYtd === null) {
    const m = latestCashMonth(pack);
    out.push({
      id: 'p-cash', area: AREA_P, level: 'warn',
      title: `No cash balance for the end of ${ytdLabel(pack)}`,
      detail: m
        ? `Runway uses ${monthLabel(m.month)} cash (${fmtMoney(Money.of(m.cash!))}) against the average loss of ${ytdLabel(pack)}: two different periods.`
        : 'Runway cannot be worked out until a cash balance is entered.',
    });
  }

  const open = pack.months.filter((m) => m.status === 'Open' && (Object.values(m.values).some((v) => v !== null) || m.cash !== null));
  if (open.length) {
    out.push({ id: 'p-open', area: AREA_P, level: 'info', title: `${open.map((m) => monthLabel(m.month)).join(', ')} has figures but is still marked Open`, detail: 'Mark a month Closed once its numbers are final, so charts and "months closed" count it.' });
  }

  for (const l of pack.lines.filter((x) => x.projection.mode === 'percentOf')) {
    const rule = l.projection as { mode: 'percentOf'; baseLineId: string; rate: string };
    const base = pack.lines.find((b) => b.id === rule.baseLineId);
    if (!base) {
      out.push({ id: `p-rule-${l.id}`, area: AREA_P, level: 'error', title: `"${l.label}" is projected from a line that no longer exists`, detail: 'Pick another base line in Outlook.' });
      continue;
    }
    const actual = Money.of(base.ytd).isZero() ? null : Money.of(l.ytd).abs().amount.dividedBy(Money.of(base.ytd).abs().amount);
    out.push({
      id: `p-rule-${l.id}`, area: AREA_P, level: 'info',
      title: `"${l.label}" is projected at ${fmtPct(rule.rate)} of "${base.label}"`,
      detail: actual ? `For comparison, ${ytdLabel(pack)} actual is ${fmtPct(actual)}.` : 'No YTD figure to compare with.',
    });
  }

  out.push({ id: 'p-burn', area: AREA_P, level: 'info', title: 'How burn and runway are worked out', detail: 'Burn is the average monthly loss over the YTD months. It is a P&L figure, not cash actually spent, so grants received late or bills paid early can make it differ from the bank balance.' });

  const unknown = pack.pipeline.deals.filter((d) => pack.pipeline.committedStages.includes(d.stage) && d.value === null);
  if (unknown.length) out.push({ id: 'p-pipe', area: AREA_P, level: 'warn', title: 'Some signed or ordered deals have no value', detail: unknown.map((d) => d.market).join(', ') });

  for (const w of pack.warnings) out.push({ id: `p-import-${w}`, area: AREA_P, level: 'warn', title: 'Import note', detail: w });
  return out;
}

export function crossChecks(set: HistoricalSet, pack: ManagementPack): Check[] {
  const out: Check[] = [];
  // A typed prior-year revenue versus the filed accounts.
  for (const t of pack.targets) {
    const m = /^fy\s?(\d{4}) commercial revenue/i.exec(t.label);
    if (!m || t.value === null) continue;
    const year = m[1]!;
    const period = mainPeriods(set).find((p) => p.endDate?.startsWith(year));
    if (!period) continue;
    const filed = incomeStatement(set).find((r) => r.id === 'revenue')?.values[period.id];
    if (!filed) continue;
    const typed = Money.of(t.value).round();
    out.push(typed.equals(filed)
      ? { id: 'x-prior-rev', area: AREA_X, level: 'ok', title: `FY${year} revenue matches the filed accounts`, detail: fmtMoney(filed) }
      : {
          id: 'x-prior-rev', area: AREA_X, level: 'warn',
          title: `FY${year} commercial revenue is ${fmtMoney(typed)} in the pack but ${fmtMoney(filed)} in the filed accounts`,
          detail: `The difference is ${fmtMoney(typed.minus(filed).abs())}. The workbook’s own charts use the pack figure; this app’s charts use the filed accounts.`,
        });
  }

  // Cash at the last balance sheet versus the latest cash this year.
  const last = mainPeriods(set).at(-1);
  const cashLine = set.balanceSheet.lines.find((l) => l.role === 'asset' && /^cash/i.test(l.label));
  const recent = latestCashMonth(pack);
  if (last && cashLine && recent?.cash) {
    const before = money(cashLine.values[last.id]);
    if (before) {
      out.push({
        id: 'x-cash', area: AREA_X, level: 'info',
        title: `Cash went from ${fmtMoney(before)} (${last.label}) to ${fmtMoney(Money.of(recent.cash))} (${monthLabel(recent.month)})`,
        detail: 'Neither file has a balance sheet or cash flow for this year, so they cannot show where the money came from. Investors will likely ask; the ledger (bank statements) will answer it.',
      });
    }
  }
  return out;
}
