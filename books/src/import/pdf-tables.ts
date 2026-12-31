import { Money } from '../domain/money';
import { parseAmount, parseDate, type Grid } from './any';
import type { BillRead } from './claude';
import { currencyIn, isAmount, leadingDate, lineText, toIso, toLines, type Cell, type Line, type Piece } from './statement';

/**
 * The other PDFs that hold their own text: figures by period (a P&L, a budget),
 * and suppliers' invoices. A table becomes rows and columns for the same check
 * page as a spreadsheet; an invoice gives a first draft of the bill form.
 */

// ---------- a table ----------

const FIGURE = /^[(\-−–]?\s*(?:S\$|US\$|\$|€|£)?\s*[(\-−]?\d[\d,.'’\u00a0\u202f ]*\)?\s*%?$/;
const isFigure = (c: Cell) => FIGURE.test(c.s) || /^[-–—]$/.test(c.s);

/** Rows and columns of the figures lined up on the pages, or null when there are none to speak of. */
export function gridOf(pages: Piece[][], name: string): Grid | null {
  const lines = toLines(pages);
  // Columns are where many figures end at the same place.
  const ends = lines.flatMap((l) => l.cells.slice(1).filter(isFigure).map((c) => c.x1)).sort((a, b) => a - b);
  const columns: { x: number; n: number }[] = [];
  for (const x of ends) {
    const last = columns.at(-1);
    if (last && x - last.x < 6) { last.x = (last.x * last.n + x) / (last.n + 1); last.n++; } else columns.push({ x, n: 1 });
  }
  const most = Math.max(0, ...columns.map((c) => c.n));
  const kept = columns.filter((c) => c.n >= Math.max(3, most * 0.25));
  if (!kept.length || most < 3) return null;

  const inColumn = (c: Cell) => kept.findIndex((k) => Math.abs(k.x - c.x1) < 7);
  const data = (l: Line) => l.cells.length > 1 && l.cells.slice(1).some((c) => isFigure(c) && inColumn(c) >= 0);
  const first = lines.findIndex(data);
  const left = Math.min(...kept.map((k, i) => k.x - (i ? (k.x - kept[i - 1]!.x) : 60)));

  const rows: string[][] = [];
  // The headings: the lines just above the first figures that stand over the columns.
  const heads: string[] = ['', ...kept.map(() => '')];
  for (const l of lines.slice(Math.max(0, first - 3), first + 1)) {
    if (l.page !== lines[first]!.page) continue;
    const years = l.cells.filter((c) => /^(?:FY\s?)?(?:19|20)\d{2}[A-Z]?$/i.test(c.s)).length;
    if (l === lines[first] && years < 1) continue;
    const over = l.cells.filter((c) => c.x1 > left);
    if (!over.length || (l !== lines[first] && over.length < Math.ceil(kept.length * 0.5))) continue;
    for (const c of l.cells) {
      const at = kept.map((k, i) => ({ i, d: Math.min(Math.abs(k.x - c.x1), c.x0 < k.x && c.x1 > k.x - 4 ? 0 : Infinity) })).sort((a, b) => a.d - b.d)[0]!;
      const to = at.d < 30 ? at.i + 1 : 0;
      heads[to] = `${heads[to]} ${c.s}`.trim();
    }
  }
  rows.push(heads.map((h, i) => h || (i ? '' : 'Line')));
  let figures = 0;
  for (const l of lines.slice(first)) {
    if (!data(l)) {
      // A title between two blocks ("Current liabilities") says what the lines below it are.
      if (l.cells.length === 1 && !isFigure(l.cells[0]!) && l.cells[0]!.s.length <= 60) rows.push([l.cells[0]!.s, ...kept.map(() => '')]);
      continue;
    }
    if (l === lines[first] && l.cells.filter((c) => /^(?:FY\s?)?(?:19|20)\d{2}[A-Z]?$/i.test(c.s)).length) continue;
    const row = heads.map(() => '');
    for (const c of l.cells) {
      const to = isFigure(c) ? inColumn(c) + 1 : 0;
      row[to] = `${row[to]} ${c.s}`.trim();
    }
    rows.push(row);
    figures++;
  }
  // What stands below the last figures is a note or a page number.
  while (rows.length > 1 && !rows.at(-1)!.slice(1).some(Boolean)) rows.pop();
  return figures > 2 ? { name, rows } : null;
}

// ---------- an invoice ----------

const BILL_WORDS = /\b(?:tax\s*invoice|invoice|receipt|bill\s*to|amount\s*due|facture|re[çc]u|credit\s*note)\b/i;

/** The words or figure printed after a label, on its line or just below it. */
function after(lines: Line[], label: RegExp, want: (s: string) => string | null, last = false): string | null {
  let found: string | null = null;
  for (const [i, l] of lines.entries()) {
    for (const [k, c] of l.cells.entries()) {
      const m = label.exec(c.s);
      if (!m) continue;
      const rest = c.s.slice(m.index + m[0].length).replace(/^[\s:#.]+/, '');
      const below = lines.slice(i + 1, i + 3).filter((x) => x.page === l.page).flatMap((x) => x.cells.filter((o) => Math.min(o.x1, c.x1) - Math.max(o.x0, c.x0) > 0));
      for (const s of [rest, ...l.cells.slice(k + 1).map((x) => x.s), ...below.map((x) => x.s)]) {
        const v = s ? want(s) : null;
        if (v === null) continue;
        found = v;
        if (!last) return found;
        break;
      }
    }
  }
  return found;
}

/** A first draft of a supplier's invoice or receipt. Null when the PDF does not look like one. */
export function billOf(pages: Piece[][], company?: string): { bill: BillRead; currency: string | null; own: boolean } | null {
  const lines = toLines(pages);
  const text = lines.map(lineText).join('\n');
  if (!BILL_WORDS.test(text)) return null;
  const money = (s: string) => { const c = s.replace(/^[A-Z]{3}\s+|\s+[A-Z]{3}$/g, ''); return isAmount(c) ? parseAmount(c) : null; };
  const day = (s: string) => { const p = leadingDate(s.trim()); return p ? toIso(p, true, null) : parseDate(s); };
  const total = after(lines, /^(?:grand\s*total|total\s*(?:amount\s*)?(?:due|payable|paid|incl\w*(?:\s*(?:of\s*)?(?:gst|vat|tax|tva))?|ttc)|amount\s*(?:due|paid|payable)|balance\s*due|net\s*[àa]\s*payer)/i, money, true)
    ?? after(lines, /^total\b(?!\s*(?:before|excl|ht))/i, money, true);
  if (total === null) return null;
  const gst = after(lines, /^(?:(?:total\s*|add:?\s*|\d+(?:\.\d+)?%\s*)*(?:gst|vat|tva|tax)\b(?!\s*(?:invoice|reg|no))(?:\s*[@(]?\s*\d+(?:\.\d+)?\s*%\)?)?)/i, money, true);
  const receipt = /\breceipt\b|\bre[çc]u\b|\bpaid\b/i.test(text) && !/amount\s*due|payment\s*due|due\s*date|please\s*pay/i.test(text);
  // The supplier signs the top of the page: the first line of words that is neither a title nor the customer.
  const title = /invoice|receipt|facture|re[çc]u|bill|^page|statement|^date|^to\b|^no\b|original|copy|credit\s*note/i;
  const top = lines.slice(0, 14).flatMap((l) => l.cells.map((c) => ({ s: c.s, h: l.h, y: l.y }))).filter((c) => /[A-Za-z\u4e00-\u9fff]{3}/.test(c.s) && !title.test(c.s) && !/\d{4,}|@|www\.|https?:/i.test(c.s) && c.s.length < 60);
  const legal = top.find((c) => /\b(?:pte\.?\s*ltd|ltd|llp|llc|inc|gmbh|sarl|sas|s\.a\.|limited|co\.)\b\.?/i.test(c.s) && !(company && c.s.toLowerCase().includes(company.toLowerCase())));
  const biggest = [...top].sort((a, b) => b.h - a.h || a.y - b.y)[0];
  const supplier = (legal ?? biggest)?.s.trim() ?? '';
  const customer = lines.findIndex((l) => /\b(?:bill(?:ed)?\s*to|sold\s*to|invoice\s*to|customer|client|attention|attn)\b/i.test(lineText(l)));
  const us = company ? lines.findIndex((l) => lineText(l).toLowerCase().includes(company.toLowerCase())) : -1;
  return {
    currency: currencyIn(text),
    /** The company's own name comes before the customer's: probably an invoice it sent. */
    own: us >= 0 && customer >= 0 && us < customer,
    bill: {
      type: receipt ? 'receipt' : 'bill', supplier: supplier.slice(0, 80),
      date: after(lines, /^(?:invoice\s*|receipt\s*|issue\s*|bill\s*|tax\s*invoice\s*)?date(?:\s*(?:of\s*issue|issued|paid))?\b|^date\s*(?:de\s*)?facture/i, day) ?? '',
      due: after(lines, /^(?:payment\s*)?due(?:\s*date|\s*on|\s*by)?\b|^date\s*due\b|^pay(?:ment)?\s*by\b|[ée]ch[ée]ance/i, day),
      number: (after(lines, /^(?:tax\s*)?(?:invoice|receipt|bill|facture|document)\s*(?:no|number|n[°o]|num|#|id)\b\.?|^(?:invoice|receipt|facture)\s*(?=[:#])/i, (s) => (/^(?=[^\s]*\d)[\w\-/.#]+/.exec(s)?.[0] ?? null)) ?? '').slice(0, 40),
      what: '', total,
      gst: gst && Money.of(gst).abs().compare(Money.of(total).abs()) < 0 && !Money.of(gst).isZero() ? gst : null,
    },
  };
}

/** Whether a PDF holds text at all: a scan has none, or only a stamp. */
export const hasText = (pages: Piece[][]) => pages.flat().reduce((n, p) => n + p.s.replace(/[\s\uE000-\uF8FF\uFFFD]/g, '').length, 0) >= Math.max(60, pages.length * 25);
