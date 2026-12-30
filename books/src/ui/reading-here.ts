import type { Bill } from '../domain/datasets';
import { TX_COLUMNS } from '../import/claude';
import { openPdfFile, PdfError, textOf, type PdfFile } from '../import/pdf-file';
import { billOf, gridOf, hasText } from '../import/pdf-tables';
import { readStatement } from '../import/statement';
import { CURRENCIES } from '../reporting/format';
import { usualLine } from '../reporting/bills';
import { app, companyName } from './app';
import { basePending, billQueue, claudeQueue, makePending, newBill, queue, type Pending, type Unread } from './importing';

/**
 * PDFs the site reads by itself, in the browser: bank and card statements, tables
 * of figures, invoices. Nothing is sent anywhere. What has no text inside (a scan,
 * a photo) waits on a page that says what to do instead.
 */

const MAX_TEXT_PAGES = 200;

const trackerCurrency = () => app.state.pack?.currency || 'SGD';
const known = (code: string | null) => (code && CURRENCIES[code] ? code : trackerCurrency());
const company = () => (companyName() === 'Your company' ? undefined : companyName());

function toCheck(fileName: string, name: string, currency: string, p: Pending): Pending {
  Object.assign(p, { name, currency, remember: false });
  const same = app.state.datasets.find((d) => d.kind === 'transactions' && !d.document && !p.document && d.name.toLowerCase() === name.toLowerCase() && d.currency === currency);
  if (p.kind === 'transactions' && same) p.target = same.id;
  p.fileName = fileName;
  return p;
}

const asStatement = (p: Pending) => Object.assign(p, { kind: 'transactions', headerRow: 0, roles: ['date', 'description', 'category', 'in', 'out', 'balance'], dayFirst: true });

/** Reads one PDF and puts what was found in line to be checked. */
export async function readPdfHere(file: File, password?: string): Promise<void> {
  const wait = (why: Unread) => { claudeQueue.push({ file, status: 'waiting', why }); };
  let opened: { pdf: PdfFile; close(): void };
  try {
    opened = await openPdfFile(file, password);
  } catch (e) {
    const trouble = e instanceof PdfError ? e.trouble : 'damaged';
    if (trouble === 'library') throw new Error('the PDF reader could not be loaded. Check the internet connection and try again.');
    if (trouble === 'damaged') throw new Error('this PDF could not be opened. It may be damaged: open it on your computer and save a new copy.');
    wait(trouble);
    return;
  }
  const { pdf, close } = opened;
  try {
    if (pdf.numPages > MAX_TEXT_PAGES) throw new Error(`this PDF has ${pdf.numPages} pages. Split it into files of up to ${MAX_TEXT_PAGES} pages.`);
    const pages = await textOf(pdf);
    if (!hasText(pages)) { wait('scan'); return; }
    const here = { file };

    const accounts = readStatement(pages, file.name);
    const words = pages.flat().map((p) => p.s).join(' ');
    // An invoice for hours worked also has dates and amounts, but no balance and no word "statement".
    const bill = billOf(pages, company());
    if (accounts.length && !(bill && !accounts.some((a) => a.check) && !/statement|relev[ée]/i.test(words))) {
      for (const a of accounts) {
        const p = toCheck(file.name, a.title, known(a.currency), asStatement(basePending(file.name, [a.grid])));
        p.readHere = { ...here, kind: 'statement', check: a.check, left: a.left };
        queue.push(p);
      }
      return;
    }
    if (bill?.own) {
      const p = asStatement(basePending(file.name, [{ name: 'Invoice', rows: [[...TX_COLUMNS], [bill.bill.date, `Invoice ${bill.bill.number}`.trim(), '', bill.bill.total, '', '']] }]));
      p.document = true;
      p.readHere = { ...here, kind: 'invoice', left: 0 };
      queue.push(toCheck(file.name, `Invoice ${bill.bill.number}`.trim(), known(bill.currency), p));
      return;
    }
    if (bill) {
      billQueue.push({ fileName: file.name, picture: await picture(pdf), bills: [withUsualLine(newBill({ ...bill.bill, currency: known(bill.currency), source: file.name }))], readHere: here });
      return;
    }
    const grid = gridOf(pages, file.name.replace(/\.[^.]+$/, ''));
    if (grid) {
      const p = makePending(file.name, [grid]);
      p.readHere = { ...here, kind: 'table', left: 0 };
      queue.push(p);
      return;
    }
    wait('unclear');
  } finally {
    close();
  }
}

function withUsualLine(b: Bill): Bill {
  const line = usualLine(b.supplier, app.state.bills);
  return line === undefined ? b : { ...b, line };
}

/** The first page as a picture, to compare with or to copy from. Null when it cannot be drawn. */
async function picture(pdf: PdfFile): Promise<string | null> {
  try {
    const page = await pdf.getPage(1);
    const one = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(3, 1300 / one.width) });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    await page.render({ canvas, viewport, background: '#fff' }).promise;
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.85));
    canvas.width = canvas.height = 1;
    return blob && URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

/** Opens an empty form for a scan or a photo, with its picture next to it. */
export async function typeItIn(file: File): Promise<void> {
  let shown: string | null = null;
  if (file.type.startsWith('image/')) shown = URL.createObjectURL(file);
  else {
    const { pdf, close } = await openPdfFile(file);
    shown = await picture(pdf);
    close();
  }
  billQueue.push({ fileName: file.name, picture: shown, bills: [newBill({ currency: trackerCurrency(), source: file.name })], readHere: { file, typed: true } });
}
