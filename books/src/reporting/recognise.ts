import type { About, What } from '../domain/figures';

/**
 * Recognises financial documents from their wording, without an AI: which
 * statement a table is, what each line is, and what a heading like "9M 2026"
 * or "Year ended 31 December 2025" covers. Used for spreadsheets, and to
 * second-guess what an AI answered.
 */

// ---------- lines ----------

/** `sure` is false when nothing in the wording said it, only its place in the table. */
export interface Seen { what: What; sure: boolean }

const TOTAL_INCOME = /^(?:sub-?)?total\b|gross (?:profit|margin|loss|surplus)|\bebitd?a?\b|(?:profit|loss|surplus|deficit|earnings|result|income)s?\b.*\b(?:before|after|for the)\b|\bnet (?:profit|loss|income|result|earnings|surplus|deficit)|^operating (?:profit|loss|income|result|surplus|deficit)|(?:profit|loss|\(loss\)) from operations|^(?:profit|loss|net|result|\(?loss\)?)(?:\s*\/?\s*\(?(?:profit|loss)\)?)?$/i;
const INCOME: [RegExp, What][] = [
  [/\bgrants?\b|subsid(?:y|ies)|jobs support|wage credit/i, 'grant'],
  [/interest (?:income|received|earned)|income from (?:fixed )?deposits/i, 'interest-income'],
  [/other (?:operating )?(?:income|gains?)|sundry income|misc\w* income|gain on (?:disposal|sale)/i, 'other-income'],
  [/exchange|\bfx\b|\bforex\b|currency (?:gain|loss)/i, 'fx'],
  [/depreciat|amorti[sz]|impairment/i, 'depreciation'],
  [/\btax(?:es|ation)?\b/i, 'tax'],
  [/financ(?:e|ing|ial) (?:cost|charge|expense)|\binterest\b/i, 'finance-cost'],
  [/cost of (?:sales|goods|revenue|services)|\bcogs\b|direct (?:cost|labou?r|material|expense)|raw materials?|subcontract|production cost|manufacturing cost|^purchases\b/i, 'cost-of-sales'],
  [/research|\br\s?(?:&|and)\s?d\b|product development|prototyp/i, 'research'],
  [/staff|salar|\bwages?\b|payroll|employee|personnel|\bcpf\b|director.{0,4} (?:fee|remuneration)|\bbonus|manpower/i, 'staff'],
  [/\brent(?:al)?s?\b|\blease|utilit|electric|\bwater\b|premises|telecom|internet|telephone/i, 'rent'],
  [/audit|legal|professional|consult|accounting|secretar|advisory|corporate fee|compliance/i, 'fees'],
  [/market|advert|promotion|travel|entertain|exhibition|trade show|selling|business development|sales commission/i, 'marketing'],
  [/\b(?:software|hosting|cloud|domain|website|it)\b(?!.*\b(?:revenue|sales|income|fees? from)\b)/i, 'other-cost'],
  [/revenue|turnover|\bsales\b|subscription|licen[cs]e (?:fee|income)|(?:service|fee|commission|rental) income/i, 'revenue'],
  [/admin|general|insur|software|bank charge|office|suppl(?:y|ies)|postage|courier|freight|repair|maintenance|subscription|miscell|sundry|expense|costs?\b|charges?\b|fees?\b/i, 'other-cost'],
];

const BALANCE: [RegExp, What][] = [
  [/overdraft/i, 'current-liability'],
  [/share capital|paid[- ]?up|\breserves?\b|retained|accumulated (?:loss|profit|deficit|earning)|shareholders?.{0,3} (?:equity|funds)|share premium|\bequity\b|share options?/i, 'equity'],
  [/\bcash\b|bank balances?|cash at bank|fixed deposits?|^bank\b(?!.*loan)/i, 'cash'],
  [/deferred tax liabilit|long[- ]term (?:loan|borrow|debt|liabilit)|convertible|\bbonds?\b|shareholders?.{0,3} loan/i, 'long-liability'],
  [/payable|accru|due to|provision|deferred (?:revenue|income)|contract liabilit|borrowing|\bloans?\b|lease liabilit|\bcreditors?\b|customer deposits?/i, 'current-liability'],
  [/property|\bplant\b|equipment|fixed assets?|intangible|goodwill|right[- ]of[- ]use|investments? in|machin|vehicle|furniture|renovation|patent|trade ?mark/i, 'fixed-asset'],
  [/receivable|inventor|\bstocks?\b|prepa|deposits?|due from|advances?|contract assets?|recoverable|\bdebtors?\b/i, 'current-asset'],
];

const CASHFLOW: [RegExp, What][] = [
  [/(?:beginning|start) of|opening/i, 'opening-cash'],
  [/end of|closing|cash (?:and cash equivalents )?at (?:the )?(?:year|period)?[- ]?end/i, 'closing-cash'],
  [/^net cash|cash (?:flows?|used|generated|provided).{0,30}activities|^net (?:increase|decrease|change|movement)|^(?:increase|decrease) in cash|^total\b/i, 'total'],
  [/purchase of|acquisition|proceeds from (?:the )?(?:sale|disposal)|capital expenditure|\bcapex\b|additions? to/i, 'investing'],
  [/\bloans?\b|borrow|\bshares?\b|dividend|lease|capital injection|convertible|\bequity\b/i, 'financing'],
];

const METRICS: [RegExp, What][] = [
  [/runway|months? of/i, 'months'],
  [/%|margin|\bgrowth\b|\bchurn\b|\brate\b|\bshare\b|retention|utili[sz]ation/i, 'percent'],
  [/cash (?:balance|position|in|at|on)|^cash$|bank balance|cash and cash/i, 'cash'],
  [/revenue|\barr\b|\bmrr\b|burn|pipeline|backlog|\bvalue\b|amount|\bcosts?\b|\bcac\b|\bltv\b|price|funding|raised|sales\b|ebitda|profit|loss|spend|cash/i, 'amount'],
];

const first = (rules: [RegExp, What][], label: string) => rules.find(([re]) => re.test(label))?.[1];

/** What one line is. `under` is the title above it, `after` the lines already recognised before it. */
export function whatOf(label: string, about: About, under = '', after: What[] = []): Seen {
  const l = label.replace(/[’]/g, "'").trim();
  if (about === 'income') {
    if (TOTAL_INCOME.test(l) && !/^(?:net |total )?(?:revenue|sales|turnover)$/i.test(l.replace(/^total /i, 'total '))) return { what: 'total', sure: true };
    if (/^total (?:revenue|sales|turnover)/i.test(l)) return { what: 'total', sure: true };
    const w = first(INCOME, l);
    if (w && !(w === 'other-cost' && /income|revenue|sales/i.test(under) && !/expense|cost/i.test(under))) return { what: w, sure: w !== 'other-cost' || /admin|general|insur|software|hosting|cloud|office|bank charge/i.test(l) };
    // Nothing in the words: income lines come first, costs after them.
    const costs = /expense|cost|overhead/i.test(under) || after.some((x) => !['revenue', 'grant', 'other-income', 'total', 'skip'].includes(x)) || after.includes('total');
    return { what: costs ? 'other-cost' : 'revenue', sure: false };
  }
  if (about === 'balance') {
    if (/^(?:sub-?)?total\b|^net (?:current |tangible )?(?:assets?|liabilit)/i.test(l)) return { what: 'total', sure: true };
    const long = /non[- ]?current|long[- ]term|fixed/i.test(under);
    const w = first(BALANCE, l);
    if (/liabilit|creditor/i.test(under) && !(w === 'equity' && /equity/i.test(under))) return { what: long ? 'long-liability' : 'current-liability', sure: true };
    if (/^(?:shareholders?.{0,3} )?(?:equity|capital)|shareholders?.{0,3} funds/i.test(under)) return { what: 'equity', sure: true };
    if (/asset/i.test(under) && w !== 'cash') return { what: long ? 'fixed-asset' : 'current-asset', sure: true };
    if (w) return { what: w, sure: true };
    return { what: after.at(-1) && after.at(-1) !== 'total' ? after.at(-1)! : 'current-asset', sure: false };
  }
  if (about === 'cashflow') {
    const w = first(CASHFLOW, l);
    if (w === 'opening-cash' || w === 'closing-cash' || w === 'total') return { what: w, sure: true };
    if (/operating/i.test(under)) return { what: 'operating', sure: true };
    if (/investing/i.test(under)) return { what: 'investing', sure: true };
    if (/financing/i.test(under)) return { what: 'financing', sure: true };
    return w ? { what: w, sure: false } : { what: 'operating', sure: false };
  }
  if (about === 'metrics') return { what: first(METRICS, l) ?? 'count', sure: first(METRICS, l) !== undefined };
  return { what: 'skip', sure: true };
}

/** Which statement a table is, from its title and its lines. */
export function aboutOf(title: string, labels: string[]): About {
  const count = (re: RegExp) => labels.filter((l) => re.test(l)).length;
  const balance = count(/total (?:assets|liabilities|equity)|receivable|payable|share capital|retained|accumulated|\binventor/i) + (/balance sheet|financial position/i.test(title) ? 4 : 0);
  const cashflow = count(/activities|cash equivalents|(?:beginning|end) of (?:the )?(?:year|period)/i) * 1.5 + (/cash ?flow/i.test(title) ? 4 : 0);
  const income = count(/revenue|\bsales\b|turnover|gross profit|expenses?|cost of|salar|before tax|net (?:profit|loss)|ebitda|depreciation/i) + (/income statement|profit|p&l|p & l|budget/i.test(title) ? 3 : 0);
  const best = Math.max(balance, cashflow, income);
  if (best < 2) return count(/\bmrr\b|\barr\b|runway|headcount|customers|churn|burn|users/i) ? 'metrics' : 'other';
  return best === cashflow ? 'cashflow' : best === balance ? 'balance' : 'income';
}

// ---------- periods ----------

export interface Period { end: string | null; months: number | null; plan: boolean }

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const mon = (s: string) => MONTHS.indexOf(s.slice(0, 3).toLowerCase()) + 1;
const full = (y: string) => (y.length === 2 ? 2000 + Number(y) : Number(y));
/** The last day of a month. */
export const monthEnd = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
const WORDS: Record<string, number> = { three: 3, six: 6, nine: 9, twelve: 12, fifteen: 15, eighteen: 18 };

/**
 * What a heading covers. `yearEnd` is the month and day the company closes its
 * year on ("12-31"), for headings that only give a year.
 */
export function periodOf(label: string, yearEnd = '12-31'): Period {
  const s = label.replace(/[–—]/g, '-').replace(/\s+/g, ' ').replace(/\b(\d{1,2})M'?(\d{2})\b/, '$1M FY$2').trim();
  const plan = /budget|forecast|project|\bplan(?:ned)?\b|target|outlook|(?:19|20)?\d{2}\s?[EFB]\b/i.test(s);
  const at = (end: string | null, months: number | null): Period => ({ end, months, plan });
  let m = new RegExp(`\\b${MONTH}\\s*(?:'?(\\d{2}|\\d{4}))?\\s*(?:-|to)\\s*${MONTH}\\.?[\\s-]*'?(\\d{4}|\\d{2})\\b`, 'i').exec(s);
  if (m) {
    const [a, b, y] = [mon(m[1]!), mon(m[3]!), full(m[4]!)];
    return at(monthEnd(y, b), ((b - a + 12) % 12) + 1);
  }
  const length = /\b(\d{1,2}|three|six|nine|twelve|fifteen|eighteen)[\s-]*months?\b/i.exec(s) ?? /\b(\d{1,2})\s?M(?=\s|FY|'?\d|$)/.exec(s);
  const long = length ? WORDS[length[1]!.toLowerCase()] ?? Number(length[1]) : /\byears?\b|\bannual\b|\bFY\s?'?\d/i.test(s) ? 12 : null;
  m = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?[\\s-]+${MONTH}\\.?,?[\\s-]+'?(\\d{4}|\\d{2})\\b`, 'i').exec(s);
  const day = m ? { d: Number(m[1]), m: mon(m[2]!), y: full(m[3]!) } : null;
  const digits = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/.exec(s) ?? null;
  const dotted = /\b(\d{1,2})[./](\d{1,2})[./](\d{4})\b/.exec(s);
  const exact = day ?? (digits ? { y: +digits[1]!, m: +digits[2]!, d: +digits[3]! } : dotted ? { y: +dotted[3]!, m: +dotted[2]!, d: +dotted[1]! } : null);
  const ytd = /\bytd\b|year[- ]to[- ]date/i.test(s);
  if (exact && exact.m >= 1 && exact.m <= 12) {
    const last = monthEnd(exact.y, exact.m);
    const end = exact.d >= 28 ? last : `${last.slice(0, 8)}${String(exact.d).padStart(2, '0')}`;
    return at(end, ytd ? exact.m : long);
  }
  m = /\bQ([1-4])[\s-]*(?:FY)?\s?'?(\d{4}|\d{2})\b/i.exec(s) ?? /\b([1-4])Q[\s-]*(?:FY)?\s?'?(\d{4}|\d{2})\b/i.exec(s);
  const back = /\b(?:FY)?'?(\d{4}|\d{2})[\s-]*Q([1-4])\b/i.exec(s);
  if (m || back) return at(monthEnd(full(m?.[2] ?? back![1]!), Number(m?.[1] ?? back![2]) * 3), 3);
  m = /\bH([12])[\s-]*(?:FY)?\s?'?(\d{4}|\d{2})\b/i.exec(s) ?? /\b([12])H[\s-]*(?:FY)?\s?'?(\d{4}|\d{2})\b/i.exec(s);
  if (m) return at(monthEnd(full(m[2]!), Number(m[1]) * 6), 6);
  m = new RegExp(`\\b${MONTH}\\.?[\\s-]*'?(\\d{4}|\\d{2})\\b`, 'i').exec(s);
  if (m) return at(monthEnd(full(m[2]!), mon(m[1]!)), ytd ? mon(m[1]!) : long && long !== 12 ? long : long ?? 1);
  m = /\b(\d{4})[-/](\d{1,2})\b/.exec(s);
  if (m && +m[2]! >= 1 && +m[2]! <= 12) return at(monthEnd(+m[1]!, +m[2]!), 1);
  m = /\b(?:FY|CY)?\s?'?((?:19|20)\d{2})(?:\s?[A-Z]{1,2})?\b/i.exec(s) ?? /\bFY\s?'?(\d{2})[A-Z]?\b/i.exec(s);
  if (m) {
    const y = full(m[1]!);
    if (long && long < 12) return at(monthEnd(y, long), long); // "9M 2026"
    const [mm, dd] = yearEnd.split('-');
    return at(Number(dd) >= 28 ? monthEnd(y, Number(mm)) : `${y}-${yearEnd}`, long ?? 12);
  }
  return at(null, long);
}
