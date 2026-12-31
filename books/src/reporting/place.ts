import type {
  HistDetailLine, HistLine, HistoricalSet, ImportedPeriod, ManagementPack, PackLine, PeriodValues, TableDataset,
} from '../domain/datasets';
import { categoryOf, COSTS, fits, type About, type What } from '../domain/figures';
import { Money } from '../domain/money';
import { slug } from '../import/grid';
import { DIRECT_COSTS, monthLabel, nextQuarterLabel, ytdLabel } from './management';
import { aboutOf, monthEnd, periodOf, whatOf, type Period } from './recognise';

/**
 * From a financial document to the sections of the site. Each line of a table is
 * something known (revenue, a cost, cash…), each column is a period, and the two
 * together say where a figure belongs: Financial statements, Year to date, the
 * Monthly tracker or the Outlook. An AI only says what things are; every sum, sign
 * and check is worked out here. Nothing changes until applyPlaces is called.
 */

// ---------- one table, ready to be checked ----------

export interface PlaceLine {
  id: string;
  label: string;
  what: What;
  /** False when what it is was only guessed from its place: worth a look. */
  sure: boolean;
  /** Worked out from printed totals, not printed itself. */
  derived?: string;
  /** Line of this year's tracker: its id, "new", or "" for none. Undefined until it is worked out. */
  line?: string;
}

export interface PlaceTable {
  /** The imported file it comes from or will become. */
  ds: TableDataset;
  about: About;
  /** What printed amounts are multiplied by: 1, 1,000 or 1,000,000. */
  times: number;
  /** Rate typed by the person for a document in another currency; "" until then. */
  rate: string;
  lines: PlaceLine[];
  periods: (ImportedPeriod & { covers: Period })[];
  /** Amounts exactly as printed, by "line|period". */
  cells: Record<string, string | null>;
  /** Where each period goes, when the person chose it. */
  chosen: Record<string, string>;
  /** Cells of the tracker that already hold another figure: replaced only when ticked. */
  replace: Set<string>;
  /** Cells an AI gave that are not in the document's own text. */
  unseen: Set<string>;
}

export const cell = (line: string, period: string) => `${line}|${period}`;

const isCost = (w: What) => COSTS.has(w) || w === 'tax';
const isLiability = (w: What) => w === 'current-liability' || w === 'long-liability';

/** Columns with a date, or all of them when none has one: a column of note numbers or a grand total says nothing about signs. */
const dated = (t: PlaceTable) => { const d = t.periods.filter((p) => p.covers.end); return d.length ? d : t.periods; };

/** −1 where a document prints costs (or debts) the other way round from this site: costs are negative here, debts positive. */
function turn(t: PlaceTable, w: What): 1 | -1 {
  const signs = (test: (w: What) => boolean) => {
    let up = 0;
    let down = 0;
    for (const l of t.lines) {
      if (!test(l.what) || l.derived) continue;
      for (const p of dated(t)) {
        const v = t.cells[cell(l.id, p.key)];
        if (v == null || Money.of(v).isZero()) continue;
        if (Money.of(v).isNegative()) down++; else up++;
      }
    }
    return { up, down };
  };
  if (t.about === 'income' && isCost(w)) { const s = signs(isCost); return s.up > s.down ? -1 : 1; }
  if (t.about === 'balance' && (isLiability(w) || w === 'equity')) { const s = signs(isLiability); return s.down > s.up ? -1 : 1; }
  return 1;
}

/** A figure as this site keeps it: in full, in S$, costs negative. Null for an empty cell. */
export function amountOf(t: PlaceTable, line: PlaceLine, period: string): Money | null {
  const v = t.cells[cell(line.id, period)];
  if (v == null) return null;
  const plain = t.about === 'metrics' && line.what !== 'cash' && line.what !== 'amount';
  const m = plain ? Money.of(v) : Money.of(v).times(String(t.times)).times(t.rate || '1').round();
  return turn(t, line.what) === -1 ? m.negated() : m;
}

/** The other way: what to keep when the person types a figure over the one shown. */
export function typed(t: PlaceTable, line: PlaceLine, period: string, value: string | null): void {
  const plain = t.about === 'metrics' && line.what !== 'cash' && line.what !== 'amount';
  const way = turn(t, line.what);
  let raw: string | null = null;
  if (value !== null) {
    const m = plain ? Money.of(value) : Money.of(value).dividedBy(String(t.times)).dividedBy(t.rate || '1');
    raw = (way === -1 ? m.negated() : m).amount.toString();
  }
  t.cells[cell(line.id, period)] = raw;
  t.unseen.delete(cell(line.id, period));
}

export interface From { yearEnd?: string; currency?: string; unseen?: string[]; times?: number; cells?: Record<string, string | null>; periods?: Period[] }

/** The month and day the company closes its year on, from the statements already there. */
export function yearEndOf(set: HistoricalSet | null): string {
  const last = set?.periods.filter((p) => p.endDate).at(-1)?.endDate;
  return last ? last.slice(5) : '12-31';
}

export function makeTable(ds: TableDataset, from: From = {}): PlaceTable {
  const about = ds.about ?? aboutOf(ds.name, ds.lines.map((l) => l.label));
  const lines: PlaceLine[] = [];
  for (const l of ds.lines) {
    const seen = whatOf(l.label, about, l.under ?? '', lines.map((x) => x.what));
    const said = l.what && fits(l.what, about) ? l.what : null;
    // The wording of a total is plain; an AI that calls it a cost would count it twice.
    const what = said === null || (seen.sure && seen.what === 'total' && said !== 'total') ? seen.what : said;
    lines.push({ id: l.id, label: l.label, what, sure: said === null ? seen.sure : said === seen.what || !seen.sure });
  }
  const t: PlaceTable = {
    ds, about, times: from.times ?? 1, rate: '', lines,
    periods: ds.periods.map((p, i) => {
      const guess = periodOf(p.label, from.yearEnd);
      const given = from.periods?.[i];
      return { ...p, covers: { end: given?.end ?? p.end ?? guess.end, months: given ? given.months ?? guess.months : p.months ?? guess.months, plan: given?.plan || p.plan || guess.plan } };
    }),
    cells: from.cells ?? Object.fromEntries(ds.lines.flatMap((l) => ds.periods.map((p) => [cell(l.id, p.key), l.values[p.key] ?? null]))),
    chosen: {}, replace: new Set(), unseen: new Set(from.unseen ?? []),
  };
  notIncome(t);
  complete(t);
  return t;
}

/**
 * Where costs are printed with a minus, an "income" line that is always negative is
 * a cost: "Software subscriptions" is money out, whatever a subscription business sells.
 */
function notIncome(t: PlaceTable): void {
  if (t.about !== 'income' || turn(t, 'other-cost') === -1) return;
  for (const l of t.lines) {
    if (!['revenue', 'grant', 'other-income', 'interest-income'].includes(l.what)) continue;
    const values = dated(t).map((p) => t.cells[cell(l.id, p.key)]).filter((v): v is string => v != null && !Money.of(v).isZero());
    if (values.length && values.every((v) => Money.of(v).isNegative()) && t.lines.some((x) => x !== l && x.what === 'revenue')) { l.what = 'other-cost'; l.sure = false; }
  }
}

/** Called again after the person changes what the table is. */
export function setAbout(t: PlaceTable, about: About): void {
  t.about = about;
  t.lines = t.lines.filter((l) => !l.derived);
  const seen: What[] = [];
  for (const l of t.lines) {
    const s = whatOf(l.label, about, t.ds.lines.find((x) => x.id === l.id)?.under ?? '', seen);
    Object.assign(l, { what: s.what, sure: s.sure, line: undefined });
    seen.push(s.what);
  }
  t.chosen = {};
  notIncome(t);
  complete(t);
}

// ---------- totals printed without their detail ----------

const GROSS = /gross (?:profit|loss|margin|surplus)/i;
const BEFORE_TAX = /before (?:income |corporate )?tax/i;
const NET = /\bnet (?:profit|loss|income|result|earnings|surplus|deficit|\(?loss)|after (?:income |corporate )?tax|(?:profit|loss|result|deficit|surplus)\)? for the (?:year|period|month)|^\(?(?:profit|loss|net result|result)\)?(?:\s*\/\s*\(?(?:profit|loss)\)?)?$/i;
const EBITDA = /\bebitda\b/i;
const REVENUE_TOTAL = /^(?:total |net )?(?:revenue|sales|turnover)|^total income/i;
const COST_TOTAL = /(?:operating|total|other|overhead).{0,20}(?:expenses?|costs?)|\bopex\b|^overheads?$/i;

const totals = (t: PlaceTable, re: RegExp) => t.lines.find((l) => l.what === 'total' && re.test(l.label));
const isRunning = (w: What) => COSTS.has(w) && !['cost-of-sales', 'depreciation', 'finance-cost'].includes(w);

/**
 * A summary often prints only totals: revenue, gross profit, EBITDA. What is
 * missing between them is worked out, so that the result comes out the same.
 */
function complete(t: PlaceTable): void {
  if (t.about !== 'income') return;
  const has = (test: (w: What) => boolean) => t.lines.some((l) => test(l.what));
  if (!has((w) => w === 'revenue')) { const l = totals(t, REVENUE_TOTAL); if (l) l.what = 'revenue'; }
  if (!has(isRunning)) { const l = t.lines.find((x) => x.what === 'total' && COST_TOTAL.test(x.label) && !/cost of/i.test(x.label)); if (l) l.what = 'other-cost'; }
  const revenue = () => t.lines.filter((l) => l.what === 'revenue');
  const between = (label: string, what: What, upper: (p: string) => Money | null, lower: (p: string) => Money | null, why: string) => {
    const line: PlaceLine = { id: `derived-${what}`, label, what, sure: true, derived: why };
    let any = false;
    const values: [string, Money][] = [];
    for (const p of t.periods) {
      const [a, b] = [upper(p.key), lower(p.key)];
      if (!a || !b) continue;
      const cost = b.minus(a);
      values.push([p.key, cost]);
      if (!cost.isZero()) any = true;
    }
    if (!any) return;
    t.lines.splice(t.lines.findIndex((l) => l.what === 'total'), 0, line);
    // Kept the way the document prints its costs.
    const way = turn(t, what);
    for (const [p, cost] of values) t.cells[cell(line.id, p)] = (way === -1 ? cost.negated() : cost).dividedBy(String(t.times)).amount.toString();
  };
  const sum = (ls: PlaceLine[]) => (p: string) => { const vs = ls.map((l) => amountOf(t, l, p)).filter((v): v is Money => v !== null); return vs.length ? Money.sum(vs) : null; };
  const one = (l: PlaceLine | undefined) => (p: string) => (l ? amountOf(t, l, p) : null);
  const gross = totals(t, GROSS);
  if (revenue().length && gross && !has((w) => w === 'cost-of-sales')) between('Cost of sales', 'cost-of-sales', sum(revenue()), one(gross), `Worked out: “${gross.label}” minus revenue`);
  const ebitda = totals(t, EBITDA);
  if (ebitda && gross && !has(isRunning)) between('Running costs', 'other-cost', one(gross), one(ebitda), `Worked out: “${ebitda.label}” minus “${gross.label}”`);
}

// ---------- does it add up? ----------

export interface Sum { ok: boolean; text: string }

const shown = (m: Money) => { const n = Number(m.toString()); return `${n < 0 ? '−' : ''}${Math.abs(n).toLocaleString('en', { maximumFractionDigits: 2 })}`; };

export function checkSums(t: PlaceTable): Sum[] {
  const out: Sum[] = [];
  const sumOf = (p: string, test: (w: What) => boolean) => Money.sum(t.lines.filter((l) => test(l.what)).map((l) => amountOf(t, l, p) ?? Money.zero()));
  // Printed figures are rounded: in thousands, a sum can be a unit or two away.
  const near = Money.of(t.times === 1 ? '1' : String(t.times * 2)).times(t.rate || '1');
  const compare = (p: { key: string; label: string }, what: string, mine: Money, printed: PlaceLine | undefined, eitherSign = false) => {
    const theirs = printed && amountOf(t, printed, p.key);
    if (!printed || !theirs) return false;
    const off = mine.minus(theirs).abs();
    const ok = off.compare(near) <= 0 || (eitherSign && mine.plus(theirs).abs().compare(near) <= 0);
    out.push(ok ? { ok, text: `${p.label}: the lines add up to the printed “${printed.label}”.` }
      : { ok, text: `${p.label}: ${what} ${shown(mine)}, but “${printed.label}” says ${shown(theirs)}, a difference of ${shown(off)}. A figure may be missing, misread or marked as the wrong thing.` });
    return true;
  };
  for (const p of dated(t)) {
    if (!t.lines.some((l) => t.cells[cell(l.id, p.key)] != null)) continue;
    if (t.about === 'income') {
      const before = sumOf(p.key, (w) => !['total', 'skip', 'tax'].includes(w));
      if (compare(p, 'the lines add up to', before, totals(t, BEFORE_TAX), true)) continue;
      const net = t.lines.find((l) => l.what === 'total' && NET.test(l.label) && !BEFORE_TAX.test(l.label));
      if (compare(p, 'the lines add up to', before.plus(sumOf(p.key, (w) => w === 'tax')), net, true)) continue;
      compare(p, 'the lines add up to', before.minus(sumOf(p.key, (w) => ['depreciation', 'finance-cost', 'interest-income'].includes(w))), totals(t, EBITDA), true);
    } else if (t.about === 'balance') {
      const assets = sumOf(p.key, (w) => ['cash', 'current-asset', 'fixed-asset'].includes(w));
      const owed = sumOf(p.key, isLiability).plus(sumOf(p.key, (w) => w === 'equity'));
      compare(p, 'the assets add up to', assets, totals(t, /total assets/i));
      if (!whole(t)) continue;
      const off = assets.minus(owed).abs();
      out.push(off.compare(near) <= 0 ? { ok: true, text: `${p.label}: assets equal liabilities plus equity.` }
        : { ok: false, text: `${p.label}: assets are ${shown(assets)} and liabilities plus equity ${shown(owed)}, a difference of ${shown(off)}. A line may be missing, misread or marked as the wrong thing.` });
    } else if (t.about === 'cashflow') {
      const net = sumOf(p.key, (w) => ['operating', 'investing', 'financing'].includes(w));
      const [open, close] = (['opening-cash', 'closing-cash'] as const).map((w) => t.lines.find((l) => l.what === w));
      const start = open && amountOf(t, open, p.key);
      if (start && close) compare(p, 'opening cash plus the movements gives', start.plus(net), close);
      else compare(p, 'the movements add up to', net, t.lines.find((l) => l.what === 'total' && /^net (?:increase|decrease|change|movement)|(?:increase|decrease) in cash/i.test(l.label)));
    }
  }
  return out;
}

/** Whether there is enough to rebuild the statement. A lone revenue line would show as pure profit. */
export function whole(t: PlaceTable): boolean {
  const has = (...ws: What[]) => t.lines.some((l) => ws.includes(l.what));
  if (t.about === 'income') return has('revenue', 'grant', 'other-income') && t.lines.some((l) => COSTS.has(l.what));
  if (t.about === 'balance') return has('cash', 'current-asset', 'fixed-asset') && has('current-liability', 'long-liability', 'equity');
  if (t.about === 'cashflow') return has('operating');
  return t.about === 'metrics';
}

// ---------- this year's figures ----------

const NEVER = '0.00';
export function newPack(company: string, year: number, ytdMonths: number, months: number, now = new Date().toISOString()): ManagementPack {
  return {
    kind: 'management', sourceName: 'Imported files', importedAt: now, company, currency: 'SGD', fiscalYear: year, ytdMonths, monthsInQuarter: 3,
    lines: [], kpis: [],
    months: Array.from({ length: months }, (_, i) => ({ month: monthEnd(year, ytdMonths + 1 + i).slice(0, 7), status: 'Open' as const, values: {}, kpis: {}, cash: null })),
    pipeline: { stages: [], committedStages: [], deals: [] }, cashEndOfYtd: null, undrawnFunding: null, targets: [],
    stated: { ytdRevenue: null, ytdCosts: null, ytdResult: null, projRevenue: null, projCosts: null, projResult: null }, warnings: [],
  };
}

const ym = (iso: string) => ({ y: Number(iso.slice(0, 4)), m: Number(iso.slice(5, 7)) });
const isMonthEnd = (iso: string) => monthEnd(ym(iso).y, ym(iso).m) === iso;

/**
 * The columns that together cover January to a given month: one "nine months"
 * column, or nine months, or three quarters side by side. Null when there is a gap.
 */
function piecesOf(t: PlaceTable, year: number, upTo: number): string[] | null {
  const mine = t.periods.filter((p) => p.covers.end && !p.covers.plan && p.covers.months && ym(p.covers.end).y === year && isMonthEnd(p.covers.end));
  const single = mine.find((p) => p.covers.months === upTo && ym(p.covers.end!).m === upTo);
  if (single) return [single.key];
  for (const size of [1, 3, 6]) {
    const chain = mine.filter((p) => p.covers.months === size).sort((a, b) => a.covers.end!.localeCompare(b.covers.end!));
    const keys: string[] = [];
    for (let m = size; m <= upTo; m += size) { const p = chain.find((x) => ym(x.covers.end!).m === m); if (!p) break; keys.push(p.key); }
    if (keys.length * size === upTo) return keys;
  }
  return null;
}

/** The year and months a tracker would need to hold what the documents say, when there is none yet. */
export function packFor(tables: PlaceTable[], company: string): ManagementPack | null {
  let best: { year: number; upTo: number } | null = null;
  const better = (year: number, upTo: number) => { if (!best || year > best.year || (year === best.year && upTo > best.upTo)) best = { year, upTo }; };
  const usable = (t: PlaceTable) => t.about === 'income' && whole(t);
  for (const t of tables.filter(usable)) {
    for (const p of t.periods) {
      if (!p.covers.end || p.covers.plan || !p.covers.months || p.covers.months >= 12) continue;
      const { y, m } = ym(p.covers.end);
      if (m < 12 && piecesOf(t, y, m)) better(y, m);
    }
  }
  if (best) { const b = best as { year: number; upTo: number }; return newPack(company, b.year, b.upTo, 3); }
  // Single months that do not start in January: the tracker starts there.
  const months = tables.filter(usable).flatMap((t) => t.periods).filter((p) => p.covers.end && !p.covers.plan && p.covers.months === 1).map((p) => p.covers.end!).sort();
  if (months.length) {
    const from = ym(months[0]!);
    const to = ym(months.at(-1)!);
    return newPack(company, from.y, from.m - 1, Math.min(12, Math.max(3, (to.y - from.y) * 12 + to.m - from.m + 1)));
  }
  // Only key figures or a cash balance at a date.
  const dates = tables.filter((t) => t.about === 'metrics').flatMap((t) => t.periods).filter((p) => p.covers.end && !p.covers.plan && isMonthEnd(p.covers.end)).map((p) => p.covers.end!).sort();
  if (dates.length) { const { y, m } = ym(dates.at(-1)!); return m === 12 ? newPack(company, y, 12, 3) : newPack(company, y, m, 3); }
  return null;
}

// ---------- where can each period go? ----------

export interface Books { set: HistoricalSet | null; pack: ManagementPack | null }

export interface Place {
  /** "" keeps the figures in the imported file only. */
  to: string;
  options: [string, string][];
  why?: string;
}

/** The statements' own period for a date, restated where there is a choice. */
function periodIn(set: HistoricalSet | null, end: string) {
  const same = set?.periods.filter((p) => p.endDate === end) ?? [];
  return same.find((p) => /restated/i.test(p.basis)) ?? same.at(-1);
}

function filledIn(set: HistoricalSet | null, end: string, about: About): boolean {
  const p = periodIn(set, end);
  if (!set || !p) return false;
  const any = (ls: { values: PeriodValues }[]) => ls.some((l) => l.values[p.id] != null);
  return about === 'income' ? any(set.detail) : about === 'balance' ? any(set.balanceSheet.lines) : any(set.cashFlow.lines);
}

/** Whether a date closes a year: the statements hold years, not the months in between. */
function closesYear(t: PlaceTable, p: PlaceTable['periods'][number], books: Books, all: PlaceTable[]): boolean {
  const end = p.covers.end!;
  if (t.about !== 'balance') return (p.covers.months ?? 0) >= 12;
  if (/^(?:FY|CY)?\s?'?\d{2,4}[A-Z]?$/i.test(p.label.trim())) return true;
  return end.endsWith('12-31') || periodIn(books.set, end) !== undefined || end.slice(5) === (books.set ? yearEndOf(books.set) : '')
    || all.some((o) => o.about === 'income' && o.periods.some((x) => x.covers.end === end && (x.covers.months ?? 0) >= 12));
}

export function placeOf(t: PlaceTable, key: string, books: Books, all: PlaceTable[] = [t]): Place {
  const p = t.periods.find((x) => x.key === key)!;
  const { end, months, plan } = p.covers;
  const file: [string, string] = ['', 'Imported file only'];
  const pack = books.pack;
  const none = (why: string, options: [string, string][] = []): Place => ({ to: t.chosen[key] ?? '', options: [file, ...options], why });
  if ((t.ds.currency ?? 'SGD') !== 'SGD' && !(Number(t.rate) > 0)) return { to: '', options: [file], why: `These amounts are in ${t.ds.currency}. Type an exchange rate above to use them.` };
  if (t.about === 'other') return none('Choose what this table is to use its figures.');
  if (!end) return none('The dates of this column are not clear.');

  const options: [string, string][] = [];
  let to = '';
  let why: string | undefined;
  const offer = (code: string, label: string, take: boolean) => { options.push([code, label]); if (take && !to) to = code; };

  if (pack && t.about !== 'cashflow') {
    const { y, m } = ym(end);
    const month = pack.months.find((x) => x.month === end.slice(0, 7));
    const flow = t.about === 'income';
    const takes = flow ? whole(t) : t.about === 'metrics' || t.lines.some((l) => l.what === 'cash');
    if (month && !plan && (flow ? months === 1 : isMonthEnd(end)) && takes) offer(`month:${month.month}`, `Monthly tracker: ${monthLabel(month.month)}`, month.status === 'Open' || !Object.keys(month.values).length);
    if (!plan && y === pack.fiscalYear && pack.ytdMonths > 0) {
      const fitsYtd = flow ? piecesOf(t, y, pack.ytdMonths)?.includes(key) : m === pack.ytdMonths && isMonthEnd(end);
      if (fitsYtd && takes) offer('ytd', `Year to date: ${ytdLabel(pack)}`, true);
      else if (flow && months && months < 12 && !month) {
        why = m <= pack.ytdMonths ? `Your year to date already runs from January to ${monthLabel(end.slice(0, 7))} or later, as one figure per line.` : `Your year to date stops at ${ytdLabel(pack).split('–').at(-1)}.`;
        if (months > 1 && m > pack.ytdMonths) why = `Your year to date stops at ${ytdLabel(pack).split('–').at(-1)}, and this column runs to ${monthLabel(end.slice(0, 7))}.`;
      }
    }
    if (flow && plan && months === 3 && takes && nextQuarterLabel(pack) === `Q${Math.ceil(m / 3)} ${y}`) offer('projection', `Outlook: ${nextQuarterLabel(pack)} projection`, true);
  }
  if (t.about !== 'metrics' && !plan && closesYear(t, p, books, all)) {
    const there = filledIn(books.set, end, t.about);
    offer('statements', there ? `Financial statements: replace ${periodIn(books.set, end)!.label}` : 'Financial statements', !there && whole(t));
    if (there) why = `${periodIn(books.set, end)!.label} is already in your statements.`;
    else if (!whole(t)) why = 'Only a part of the statement is here, so the result would be wrong.';
  }
  if (!options.length && !why) {
    why = plan ? 'A plan or a forecast. It is kept apart from actual figures.'
      : t.about === 'income' && !whole(t) ? 'Only a part of the statement is here, so the result would be wrong.'
      : t.about === 'balance' ? 'Not the end of a year, and not a month of your tracker.'
      : t.about === 'cashflow' ? 'Only full years go in the cash flow statement.'
      : 'This period has no place in your tracker.';
  }
  const chosen = t.chosen[key];
  const now = chosen !== undefined && (chosen === '' || options.some(([o]) => o === chosen)) ? chosen : to;
  return { to: now, options: [file, ...options], why: now === '' ? why : undefined };
}

// ---------- lines of this year's tracker ----------

const plainWords = (s: string) => new Set(s.toLowerCase().split(/[^\p{L}\d]+/u).filter((w) => w.length > 2 && !['and', 'the', 'other', 'cost', 'costs', 'expense', 'expenses', 'fees', 'total'].includes(w)).map((w) => (w.length > 4 ? w.replace(/s$/, '') : w)));

export const kindOf = (w: What): PackLine['kind'] => (['revenue', 'grant', 'other-income', 'interest-income'].includes(w) ? 'revenue' : 'cost');

/** The tracker's own line for a name: the same name, or the only one that shares its words. */
export function lineFor(pack: ManagementPack, l: PlaceLine): string {
  const same = pack.lines.filter((x) => x.kind === kindOf(l.what));
  const exact = same.find((x) => slug(x.label) === slug(l.label)) ?? pack.lines.find((x) => slug(x.label) === slug(l.label));
  if (exact) return exact.id;
  const words = plainWords(l.label);
  const scored = same.map((x) => ({ x, n: [...plainWords(x.label)].filter((w) => words.has(w)).length })).filter((s) => s.n > 0).sort((a, b) => b.n - a.n);
  return scored[0] && scored[0].n > (scored[1]?.n ?? 0) ? scored[0].x.id : 'new';
}

/** Lines that can go to the tracker, each with its own line there. */
export const lineIn = (t: PlaceTable, l: PlaceLine, pack: ManagementPack | null): string => {
  if (t.about !== 'income' || ['total', 'skip', 'tax'].includes(l.what)) return '';
  if (l.line !== undefined && (l.line === '' || l.line === 'new' || pack?.lines.some((x) => x.id === l.line))) return l.line;
  return pack ? lineFor(pack, l) : 'new';
};

// ---------- what would change ----------

const kpiFor = (pack: ManagementPack, label: string) => pack.kpis.find((k) => slug(k.label) === slug(label) && !k.derived);

/** The figure already in the tracker at the place of a cell, when it is another one. */
export function clashOf(t: PlaceTable, l: PlaceLine, period: string, to: string, pack: ManagementPack | null): Money | null {
  if (!pack || !to || to === 'statements') return null;
  const mine = amountOf(t, l, period);
  if (!mine) return null;
  const month = to.startsWith('month:') ? pack.months.find((m) => m.month === to.slice(6)) : undefined;
  let now: string | null | undefined = null;
  if (t.about === 'income') {
    const id = lineIn(t, l, pack);
    const line = pack.lines.find((x) => x.id === id);
    if (!line) return null;
    now = month ? month.values[id] : to === 'ytd' ? line.ytd : line.projection.mode === 'fixed' ? line.projection.amount : null;
  } else if (l.what === 'cash') now = month ? month.cash : pack.cashEndOfYtd;
  else { const k = kpiFor(pack, l.label); now = k && (month ? month.kpis[k.id] : k.ytdActual); }
  if (now == null || Money.of(now).isZero() || Money.of(now).equals(mine)) return null;
  // Several columns that add up to the year to date are compared as one.
  if (to === 'ytd' && t.about === 'income') {
    const all = t.periods.filter((p) => placeOf(t, p.key, { set: null, pack }).to === 'ytd').map((p) => amountOf(t, l, p.key) ?? Money.zero());
    if (all.length > 1 && Money.sum(all).equals(Money.of(now))) return null;
  }
  return Money.of(now);
}

/** Lines of a balance sheet that count for the tracker: only cash. */
export const counts = (t: PlaceTable, l: PlaceLine, to: string): boolean => {
  if (!to || l.what === 'skip') return false;
  if (to === 'statements') return true;
  return t.about === 'income' ? !['total', 'tax'].includes(l.what) : t.about === 'balance' ? l.what === 'cash' : t.about === 'metrics';
};

export interface Done { set: HistoricalSet | null; pack: ManagementPack | null; did: string[] }

const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

/** Works on copies: the books given are left as they are. */
export function applyPlaces(tables: PlaceTable[], books: Books, planned: ManagementPack | null, company: string, now = new Date().toISOString()): Done {
  let set = books.set && structuredClone(books.set);
  let pack = books.pack && structuredClone(books.pack);
  const target = { set: books.set, pack: books.pack ?? planned };
  const did = new Map<string, string[]>();
  fresh.clear();
  const say = (where: string, what: string) => did.set(where, [...new Set([...(did.get(where) ?? []), what])]);

  for (const t of tables) {
    for (const p of t.periods) {
      const { to } = placeOf(t, p.key, target, tables);
      if (!to) continue;
      const lines = t.lines.filter((l) => counts(t, l, to) && amountOf(t, l, p.key) !== null);
      if (!lines.length) continue;
      if (to === 'statements') {
        set ??= { kind: 'historical', sourceName: t.ds.sources.at(-1) ?? '', importedAt: now, company, currency: 'SGD', periods: [], detail: [], filedPbt: {}, incomeStatementStated: {}, balanceSheet: { lines: [], stated: {} }, cashFlow: { lines: [], stated: {} }, flags: [], warnings: [] };
        const label = putStatement(set, t, p, lines);
        say(({ income: 'Income statement', balance: 'Balance sheet', cashflow: 'Cash flow statement' } as Record<string, string>)[t.about]!, label);
        continue;
      }
      pack ??= structuredClone(planned!);
      const month = to.startsWith('month:') ? pack.months.find((m) => m.month === to.slice(6)) : undefined;
      for (const l of lines) {
        const v = amountOf(t, l, p.key)!;
        if (clashOf(t, l, p.key, to, target.pack) && !t.replace.has(cell(l.id, p.key))) continue;
        const where = month ? `Monthly tracker, ${monthLabel(month.month)}` : to === 'ytd' ? `Year to date (${ytdLabel(pack)})` : `Outlook (${nextQuarterLabel(pack)})`;
        if (t.about === 'income') {
          const line = trackerLine(pack, t, l, target.pack);
          if (!line) continue;
          putInLine(line, month, to, v);
          say(where, 'income and costs');
        } else if (l.what === 'cash') {
          if (month) month.cash = v.toString(); else pack.cashEndOfYtd = v.toString();
          say(where, 'cash');
        } else {
          const k = kpiFor(pack, l.label) ?? (pack.kpis.push({ id: uniqueId(slug(l.label) || 'figure', pack.kpis.map((x) => x.id)), label: l.label, unit: { amount: 'S$', percent: '%', months: 'months' }[l.what as string] ?? '', ytdActual: null, target: null, kind: 'stock' }), pack.kpis.at(-1)!);
          const plain = v.amount.toString();
          if (month) month.kpis[k.id] = plain; else k.ytdActual = plain;
          say(where, 'key figures');
        }
      }
    }
  }
  if (pack) {
    // The workbook's own totals no longer describe lines that have changed.
    if ([...did.keys()].some((k) => k.startsWith('Year to date'))) Object.assign(pack.stated, { ytdRevenue: null, ytdCosts: null, ytdResult: null });
    if ([...did.keys()].some((k) => k.startsWith('Outlook'))) Object.assign(pack.stated, { projRevenue: null, projCosts: null, projResult: null });
  }
  return { set, pack, did: [...did].map(([where, what]) => `${where}: ${list(what)}`) };
}

const uniqueId = (base: string, taken: string[]) => { let id = base; for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`; return id; };

function trackerLine(pack: ManagementPack, t: PlaceTable, l: PlaceLine, before: ManagementPack | null): PackLine | null {
  const id = lineIn(t, l, before);
  if (!id) return null;
  const known = pack.lines.find((x) => (id === 'new' ? slug(x.label) === slug(l.label) && x.kind === kindOf(l.what) : x.id === id));
  if (known) return known;
  const kind = kindOf(l.what);
  const category = l.what === 'cost-of-sales' ? DIRECT_COSTS : categoryOf(l.what) ?? 'Uncategorised';
  // A category the tracker already uses under another name is kept.
  const like = pack.lines.find((x) => x.kind === 'cost' && x.costCategory && slug(x.costCategory).split('-')[0] === slug(category).split('-')[0]);
  const line: PackLine = {
    id: uniqueId(slug(l.label) || 'line', pack.lines.map((x) => x.id)), label: l.label, kind, ytd: NEVER, projection: { mode: 'fixed', amount: NEVER }, oneOff: false,
    ...(kind === 'revenue' ? { revenueType: l.what === 'revenue' ? 'Commercial' as const : l.what === 'grant' ? 'Grant' as const : 'Other' as const } : { costCategory: like?.costCategory ?? category }),
  };
  const after = pack.lines.map((x) => x.kind).lastIndexOf(kind);
  pack.lines.splice(after === -1 ? (kind === 'revenue' ? 0 : pack.lines.length) : after + 1, 0, line);
  return line;
}

/** Cells already written during this import: the next amount for the same place is added to it. */
const fresh = new Map<PackLine, Set<string>>();
function putInLine(line: PackLine, month: ManagementPack['months'][number] | undefined, to: string, v: Money): void {
  const done = fresh.get(line) ?? new Set<string>();
  fresh.set(line, done);
  const now = month ? month.values[line.id] : to === 'ytd' ? line.ytd : line.projection.mode === 'fixed' ? line.projection.amount : null;
  const next = (done.has(to) && now != null ? Money.of(now).plus(v) : v).round().toString();
  done.add(to);
  if (month) month.values[line.id] = next; else if (to === 'ytd') line.ytd = next; else line.projection = { mode: 'fixed', amount: next };
}

/** Puts one period of one statement in, replacing what that period held. Returns its name. */
function putStatement(set: HistoricalSet, t: PlaceTable, p: PlaceTable['periods'][number], lines: PlaceLine[]): string {
  const end = p.covers.end!;
  let period = periodIn(set, end);
  if (!period) {
    const short = set.periods.length > 0 && set.periods.every((x) => /^FY\d{2}A?$/.test(x.label));
    const label = short ? `FY${end.slice(2, 4)}${set.periods.every((x) => x.label.endsWith('A')) ? 'A' : ''}` : `FY${end.slice(0, 4)}`;
    const months = t.about === 'balance' ? 12 : p.covers.months ?? 12;
    period = { id: uniqueId(slug(`${label} Reported`), set.periods.map((x) => x.id)), label, basis: months === 12 ? 'Reported' : `${months}M · Reported`, months, endDate: end };
    set.periods.push(period);
    set.periods.sort((a, b) => (a.endDate ?? '').localeCompare(b.endDate ?? ''));
  }
  if (t.about !== 'balance' && p.covers.months) period.months = p.covers.months;
  const id = period.id;
  const value = (l: PlaceLine) => amountOf(t, l, p.key)!.toString();
  const note = (stated: Record<string, PeriodValues>, key: string, v: string | null) => { (stated[key] ??= {})[id] = v; };
  const add = (values: PeriodValues, v: string) => { values[id] = values[id] == null ? v : Money.of(values[id]!).plus(Money.of(v)).toString(); };

  if (t.about === 'income') {
    for (const d of set.detail) d.values[id] = null;
    for (const s of Object.values(set.incomeStatementStated)) s[id] = null;
    set.filedPbt[id] = null;
    for (const l of lines) {
      if (l.what === 'tax') { note(set.incomeStatementStated, 'income-tax-expense', value(l)); continue; }
      const category = categoryOf(l.what);
      if (!category) continue;
      let d = set.detail.find((x) => x.category === category && slug(x.label) === slug(l.label));
      if (!d) set.detail.push(d = { id: uniqueId(slug(l.label) || 'line', set.detail.map((x) => x.id)), label: l.label, category, values: {} } satisfies HistDetailLine);
      add(d.values, value(l));
    }
    const before = totals(t, BEFORE_TAX);
    const printed = before && amountOf(t, before, p.key);
    if (printed) {
      // "Loss before tax 255" is printed without a minus.
      const mine = Money.sum(lines.filter((l) => !['total', 'tax'].includes(l.what)).map((l) => amountOf(t, l, p.key)!));
      set.filedPbt[id] = (mine.isNegative() !== printed.isNegative() && mine.plus(printed).abs().compare(mine.minus(printed).abs()) < 0 ? printed.negated() : printed).toString();
    }
    const gross = totals(t, GROSS);
    if (gross && amountOf(t, gross, p.key)) note(set.incomeStatementStated, 'gross-profit', value(gross));
  } else if (t.about === 'balance') {
    const lists = set.balanceSheet;
    for (const l of lists.lines) l.values[id] = null;
    for (const s of Object.values(lists.stated)) s[id] = null;
    for (const l of lines) {
      if (l.what === 'total') {
        const key = slug(l.label);
        if (['total-assets', 'total-liabilities', 'total-equity', 'total-current-assets', 'total-current-liabilities', 'total-non-current-assets', 'total-non-current-liabilities'].includes(key)) note(lists.stated, key, value(l));
        continue;
      }
      const role = l.what === 'equity' ? 'equity' : isLiability(l.what) ? 'liability' : 'asset';
      const group = l.what === 'fixed-asset' || l.what === 'long-liability' ? 'non-current' : 'current';
      // The site finds the cash of a balance sheet by its name.
      const known = l.what === 'cash' ? lists.lines.find((x) => x.role === 'asset' && /^cash/i.test(x.label)) : undefined;
      const label = l.what === 'cash' && !/^cash/i.test(l.label) ? `Cash: ${l.label}` : l.label;
      let line: HistLine | undefined = known ?? lists.lines.find((x) => x.role === role && (role === 'equity' || x.group === group) && slug(x.label) === slug(label));
      if (!line) lists.lines.push(line = { id: uniqueId(slug(label) || 'line', lists.lines.map((x) => x.id)), label, values: {}, role, ...(role === 'equity' ? {} : { group }) });
      add(line.values, value(l));
    }
  } else {
    const lists = set.cashFlow;
    for (const l of lists.lines) l.values[id] = null;
    for (const s of Object.values(lists.stated)) s[id] = null;
    for (const l of lines) {
      if (l.what === 'opening-cash' || l.what === 'closing-cash') { note(lists.stated, l.what, value(l)); continue; }
      if (l.what === 'total') continue;
      const section = l.what as NonNullable<HistLine['section']>;
      let line = lists.lines.find((x) => x.section === section && slug(x.label) === slug(l.label));
      if (!line) lists.lines.push(line = { id: uniqueId(slug(l.label) || 'line', lists.lines.map((x) => x.id)), label: l.label, values: {}, section });
      add(line.values, value(l));
    }
  }
  return period.label;
}

/** The imported file as it should be kept: full amounts, as printed otherwise, with what each line is. */
export function fileOf(t: PlaceTable, books: Books, all: PlaceTable[], now = new Date().toISOString()): TableDataset {
  const where = [...new Set(t.periods.map((p) => placeOf(t, p.key, books, all)).filter((x) => x.to).map((x) => (x.to === 'statements' ? 'Financial statements' : x.to === 'ytd' ? 'Year to date' : x.to === 'projection' ? 'Outlook' : 'Monthly tracker')))];
  const full = (v: string | null, plain: boolean) => (v === null ? null : plain ? v : Money.of(v).times(String(t.times)).round().toString());
  return {
    ...t.ds, about: t.about,
    periods: t.periods.map(({ covers, ...p }) => ({ ...p, months: covers.months, end: covers.end, ...(covers.plan ? { plan: true } : {}) })),
    lines: t.ds.lines.map((l) => {
      const mine = t.lines.find((x) => x.id === l.id)!;
      const plain = t.about === 'metrics' && mine.what !== 'cash' && mine.what !== 'amount';
      return { ...l, what: mine.what, values: Object.fromEntries(t.periods.map((p) => [p.key, full(t.cells[cell(l.id, p.key)] ?? null, plain)])) };
    }),
    ...(where.length ? { placed: { at: now, where } } : {}),
  };
}
