import { ClaudeError } from '../import/claude';
import type { PictureNote, Turn } from './answer';

/**
 * Turns a PDF or a photo into pictures Claude can look at. Each picture sent
 * from a Claude page is reduced to about 1.2 megapixels, too little for the
 * small print of a scanned A4 page. So a scan is cut into strips, between two
 * lines where possible. A PDF that holds its own text gives that text as well.
 *
 * PDFs are drawn by pdf.js (Mozilla, Apache 2.0), kept beside the page and
 * loaded only when a PDF is opened. The file itself never leaves the browser.
 */

const PICTURE_PIXELS = 1_180_000;
const LOOK_PIXELS = 420_000;
export const MAX_PAGES = 60;
/** Below this, a page's "text" is a stamp or a page number on a scan. */
const MIN_TEXT = 80;

export interface Page {
  number: number;
  /** Null for a photo or a scan. */
  text: string | null;
  pictures: { blob: Blob; note: PictureNote }[];
}

export interface Source {
  pageCount: number;
  /** Pages without text of their own, which may lie on their side. */
  scans: number[];
  /** A small picture, to see which way up the page is. */
  look(page: number): Promise<Blob>;
  read(page: number, turn: Turn): Promise<Page>;
  close(): void;
}

export async function openSource(file: File, signal: AbortSignal): Promise<Source> {
  return file.name.toLowerCase().endsWith('.pdf') ? openPdf(file, signal) : openPhoto(file);
}

// ---------- pictures ----------

function canvasOf(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new ClaudeError('This browser could not prepare the pages. Close other tabs and try again.');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return [canvas, ctx];
}

/** Gives a canvas's memory back at once: phones allow only a few large ones. */
const release = (c: HTMLCanvasElement) => { c.width = 1; c.height = 1; };

async function jpeg(canvas: HTMLCanvasElement): Promise<Blob> {
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.88));
  if (!blob) throw new ClaudeError('This browser could not prepare the pages. Close other tabs and try again.');
  return blob;
}

function turned(from: HTMLCanvasElement, turn: Turn): HTMLCanvasElement {
  if (!turn) return from;
  const side = turn % 180 !== 0;
  const [to, ctx] = canvasOf(side ? from.height : from.width, side ? from.width : from.height);
  ctx.translate(to.width / 2, to.height / 2);
  ctx.rotate((turn * Math.PI) / 180);
  ctx.drawImage(from, -from.width / 2, -from.height / 2);
  release(from);
  return to;
}

/** How dark each row of a band is, from 0 to 1, after evening out the paper's own grey. */
function ink(canvas: HTMLCanvasElement, top: number, height: number): number[] {
  const ctx = canvas.getContext('2d')!;
  const { data, width } = ctx.getImageData(0, top, canvas.width, height);
  const rows: number[] = [];
  for (let y = 0; y < height; y++) {
    const light: number[] = [];
    for (let x = 0; x < width; x += 2) { const i = (y * width + x) * 4; light.push(0.3 * data[i]! + 0.59 * data[i + 1]! + 0.11 * data[i + 2]!); }
    const paper = [...light].sort((a, b) => a - b)[Math.floor(light.length * 0.7)]!;
    rows.push(light.filter((l) => l < paper - 60).length / light.length);
  }
  return rows;
}

/** The middle of the widest blank gap near a height, or null when every row there crosses something (a tilted scan). */
export function quietRow(rows: number[], blank = 0.004, least = 4): number | null {
  let best: { at: number; size: number } | null = null;
  for (let y = 0; y < rows.length;) {
    if (rows[y]! > blank) { y++; continue; }
    let end = y;
    while (end < rows.length && rows[end]! <= blank) end++;
    if (end - y >= least && (!best || end - y > best.size)) best = { at: Math.floor((y + end) / 2), size: end - y };
    y = end;
  }
  return best?.at ?? null;
}

/** Cuts a page into strips small enough to stay sharp, from top to bottom. */
async function strips(page: HTMLCanvasElement, number: number, parts: number): Promise<Page['pictures']> {
  if (parts === 1) return [{ blob: await jpeg(page), note: { page: number, part: 1, parts: 1, repeats: false } }];
  const cuts = [0];
  const repeats = [0];
  for (let i = 1; i < parts; i++) {
    const near = Math.round((page.height * i) / parts);
    const reach = Math.round(page.height * 0.05);
    const quiet = quietRow(ink(page, near - reach, 2 * reach));
    cuts.push(quiet === null ? near : near - reach + quiet);
    repeats.push(quiet === null ? Math.round(page.height * 0.045) : 0);
  }
  cuts.push(page.height);
  const out: Page['pictures'] = [];
  for (let i = 0; i < parts; i++) {
    const again = repeats[i]!;
    const top = cuts[i]! - again;
    const [strip, ctx] = canvasOf(page.width, cuts[i + 1]! - top);
    ctx.drawImage(page, 0, -top);
    if (again) {
      ctx.fillStyle = 'rgba(255, 255, 255, .55)';
      ctx.fillRect(0, 0, strip.width, again);
      ctx.fillStyle = '#d33';
      ctx.fillRect(0, again - 1, strip.width, 2);
    }
    out.push({ blob: await jpeg(strip), note: { page: number, part: i + 1, parts, repeats: again > 0 } });
    release(strip);
  }
  return out;
}

// ---------- a photo ----------

async function openPhoto(file: File): Promise<Source> {
  let photo: ImageBitmap;
  try { photo = await createImageBitmap(file); } catch { throw new ClaudeError('This picture could not be opened. Save it as a JPEG or PNG and try again.'); }
  const draw = (pixels: number): HTMLCanvasElement => {
    const scale = Math.min(1, Math.sqrt(pixels / (photo.width * photo.height)));
    const [canvas, ctx] = canvasOf(photo.width * scale, photo.height * scale);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(photo, 0, 0, canvas.width, canvas.height);
    return canvas;
  };
  return {
    pageCount: 1,
    scans: [1],
    look: async () => { const c = draw(LOOK_PIXELS); const b = await jpeg(c); release(c); return b; },
    read: async (_, turn) => {
      const full = turned(draw(3 * PICTURE_PIXELS), turn);
      const parts = Math.min(3, Math.max(1, Math.round((full.width * full.height) / PICTURE_PIXELS)));
      const pictures = await strips(full, 1, parts);
      release(full);
      return { number: 1, text: null, pictures };
    },
    close: () => photo.close(),
  };
}

// ---------- a PDF ----------

/** The few parts of pdf.js used here. */
interface PdfText { str?: string; transform?: number[]; width?: number; height?: number }
interface PdfViewport { width: number; height: number; transform: number[] }
interface PdfPage {
  getViewport(o: { scale: number }): PdfViewport;
  getTextContent(): Promise<{ items: PdfText[] }>;
  render(o: { canvas: HTMLCanvasElement; viewport: PdfViewport; background: string }): { promise: Promise<void>; cancel(): void };
  cleanup(): void;
}
interface PdfFile { numPages: number; getPage(n: number): Promise<PdfPage> }
interface PdfLibrary {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument(o: Record<string, unknown>): { promise: Promise<PdfFile>; destroy(): Promise<void> };
}

const beside = (path: string) => new URL(`pdf/${path}`, document.baseURI).href;
let library: Promise<PdfLibrary> | null = null;

/** Character maps, stand-in fonts and picture decoders, fetched only when a PDF needs them. */
const extras = new Map<string, Promise<Record<string, string>>>();
class Extras {
  async fetch({ kind, filename }: { kind: string; filename: string }): Promise<Uint8Array> {
    const file = ({ cMapUrl: 'cmaps.json', standardFontDataUrl: 'fonts.json', wasmUrl: 'decoders.json' } as Record<string, string>)[kind];
    if (!file) throw new Error(`Unknown data: ${kind}`);
    if (!extras.has(file)) extras.set(file, fetch(beside(file)).then((r) => { if (!r.ok) throw new Error(`${file}: ${r.status}`); return r.json() as Promise<Record<string, string>>; }));
    const data = (await extras.get(file)!)[filename];
    if (data === undefined) throw new Error(`${filename} is not in ${file}`);
    return Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  }
}

function pdfLibrary(): Promise<PdfLibrary> {
  library ??= (import(/* @vite-ignore */ beside('pdf.min.mjs')) as Promise<PdfLibrary>).then((lib) => {
    lib.GlobalWorkerOptions.workerSrc = beside('pdf.worker.min.mjs');
    return lib;
  }).catch(() => { library = null; throw new ClaudeError('The PDF reader could not be loaded. Check the internet connection and try again.', true); });
  return library;
}

/** The text of a page, laid out like the page: each piece starts in the column where it is printed. */
export function layOut(items: { x: number; y: number; w: number; h: number; s: string }[]): string {
  const usable = items.filter((t) => t.s.trim() !== '');
  if (!usable.length) return '';
  const widths = usable.map((t) => t.w / Math.max(1, t.s.length)).filter((w) => w > 0).sort((a, b) => a - b);
  const char = Math.max(2, widths[Math.floor(widths.length * 0.4)] ?? 5);
  const lines: { y: number; h: number; items: typeof usable }[] = [];
  for (const t of [...usable].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const line = lines.at(-1);
    if (line && Math.abs(t.y - line.y) <= Math.max(2, Math.min(line.h, t.h) * 0.45)) line.items.push(t);
    else lines.push({ y: t.y, h: t.h || 8, items: [t] });
  }
  return lines.map((line) => {
    let out = '';
    let end = -Infinity;
    for (const t of line.items.sort((a, b) => a.x - b.x)) {
      const gap = t.x - end;
      const column = Math.round(t.x / char);
      if (out && gap < char * 0.25) out += t.s;
      else if (out && gap < char * 1.8) out += ` ${t.s}`;
      else out = `${out.padEnd(Math.max(column, out ? out.length + 2 : 0))}${t.s}`;
      end = t.x + t.w;
    }
    return out.trimEnd();
  }).join('\n');
}

async function openPdf(file: File, signal: AbortSignal): Promise<Source> {
  const lib = await pdfLibrary();
  const task = lib.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    BinaryDataFactory: Extras, useWorkerFetch: false, cMapUrl: 'x/', cMapPacked: true, standardFontDataUrl: 'x/', wasmUrl: beside('decoders/'),
    enableXfa: false, stopAtErrors: false,
  });
  const close = () => { void task.destroy().catch(() => undefined); };
  signal.addEventListener('abort', close, { once: true });
  let pdf: PdfFile;
  try {
    pdf = await task.promise;
  } catch (e) {
    if (signal.aborted) throw new ClaudeError('Stopped.');
    if ((e as Error).name === 'PasswordException') throw new ClaudeError('This PDF is locked with a password. Open it, print it to a new PDF (or save a copy without the password), and drop that one.');
    throw new ClaudeError('This PDF could not be opened. It may be damaged: open it on your computer and save a new copy, or take a screenshot of each page.');
  }
  if (pdf.numPages > MAX_PAGES) { close(); throw new ClaudeError(`This PDF has ${pdf.numPages} pages, and ${MAX_PAGES} can be read in one go. Split it into smaller files and drop them one at a time.`); }

  const texts = new Map<number, string>();
  const scans: number[] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    if (signal.aborted) throw new ClaudeError('Stopped.');
    const page = await pdf.getPage(n);
    const view = page.getViewport({ scale: 1 });
    const [a, b, c, d, e, f] = view.transform as [number, number, number, number, number, number];
    const items = (await page.getTextContent()).items.flatMap((t) => {
      if (!t.str || !t.transform) return [];
      const [, , , , tx, ty] = t.transform as [number, number, number, number, number, number];
      return [{ s: t.str, x: a * tx + c * ty + e, y: b * tx + d * ty + f, w: t.width ?? 0, h: t.height ?? 0 }];
    });
    const text = layOut(items);
    const letters = text.replace(/\s/g, '');
    const odd = (letters.match(/[\uFFFD\uE000-\uF8FF\u0000-\u001F]/g) ?? []).length;
    if (letters.length >= MIN_TEXT && odd < letters.length * 0.1) texts.set(n, text.slice(0, 24_000)); else scans.push(n);
    page.cleanup();
  }

  const draw = async (n: number, pixels: number): Promise<HTMLCanvasElement> => {
    const page = await pdf.getPage(n);
    const one = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(6, Math.sqrt(pixels / (one.width * one.height))) });
    const [canvas] = canvasOf(viewport.width, viewport.height);
    const job = page.render({ canvas, viewport, background: '#fff' });
    const stop = () => job.cancel();
    signal.addEventListener('abort', stop, { once: true });
    try { await job.promise; } catch (e) {
      if (signal.aborted) throw new ClaudeError('Stopped.');
      throw new ClaudeError(`Page ${n} of this PDF could not be drawn (${(e as Error).message}).`);
    } finally { signal.removeEventListener('abort', stop); page.cleanup(); }
    return canvas;
  };
  return {
    pageCount: pdf.numPages,
    scans,
    look: async (n) => { const c = await draw(n, LOOK_PIXELS); const b = await jpeg(c); release(c); return b; },
    read: async (n, turn) => {
      const text = texts.get(n) ?? null;
      const parts = text ? 1 : 2;
      const canvas = turned(await draw(n, parts * PICTURE_PIXELS), turn);
      const pictures = await strips(canvas, n, parts);
      release(canvas);
      return { number: n, text, pictures };
    },
    close,
  };
}
