import type { Piece } from './statement';

/**
 * Opens a PDF in the browser with pdf.js (Mozilla, Apache 2.0). The library is
 * kept beside the page, in pdf/, and loaded only when a PDF is opened. The file
 * itself never leaves the browser.
 */

export interface PdfText { str?: string; transform?: number[]; width?: number; height?: number }
export interface PdfViewport { width: number; height: number; transform: number[] }
export interface PdfPage {
  getViewport(o: { scale: number }): PdfViewport;
  getTextContent(): Promise<{ items: PdfText[] }>;
  render(o: { canvas: HTMLCanvasElement; viewport: PdfViewport; background: string }): { promise: Promise<void>; cancel(): void };
  cleanup(): void;
}
export interface PdfFile { numPages: number; getPage(n: number): Promise<PdfPage> }
interface PdfLibrary {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument(o: Record<string, unknown>): { promise: Promise<PdfFile>; destroy(): Promise<void> };
}

export type PdfTrouble = 'locked' | 'wrong-password' | 'damaged' | 'library';
export class PdfError extends Error {
  constructor(readonly trouble: PdfTrouble) { super(trouble); }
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
  library ??= (import(/* @vite-ignore */ beside('pdf.min.js')) as Promise<PdfLibrary>).then((lib) => {
    lib.GlobalWorkerOptions.workerSrc = beside('pdf.worker.min.js');
    return lib;
  }).catch(() => { library = null; throw new PdfError('library'); });
  return library;
}

/** `password` is only used to open the file, and is not kept. */
export async function openPdfFile(file: Blob, password?: string): Promise<{ pdf: PdfFile; close(): void }> {
  const lib = await pdfLibrary();
  const task = lib.getDocument({
    data: new Uint8Array(await file.arrayBuffer()), password,
    BinaryDataFactory: Extras, useWorkerFetch: false, cMapUrl: 'x/', cMapPacked: true, standardFontDataUrl: 'x/', wasmUrl: beside('decoders/'),
    // The stand-in fonts of pdf/ rather than the computer's own, so every page is drawn the same everywhere.
    useSystemFonts: false, enableXfa: false, stopAtErrors: false,
  });
  const close = () => { void task.destroy().catch(() => undefined); };
  try {
    return { pdf: await task.promise, close };
  } catch (e) {
    close();
    if ((e as Error).name === 'PasswordException') throw new PdfError(password ? 'wrong-password' : 'locked');
    throw new PdfError('damaged');
  }
}

/** The text of one page with its places, measured from the top left. */
export function piecesOf(items: PdfText[], view: PdfViewport): Piece[] {
  const [a, b, c, d, e, f] = view.transform as [number, number, number, number, number, number];
  return items.flatMap((t) => {
    if (!t.str || !t.transform) return [];
    const [ta, tb, , , tx, ty] = t.transform as [number, number, number, number, number, number];
    // Slanted text is a watermark ("COPY"), not a line of the page.
    const angle = Math.atan2(b * ta + d * tb, a * ta + c * tb);
    if (Math.abs(angle) > 0.09) return [];
    return [{ s: t.str, x: a * tx + c * ty + e, y: b * tx + d * ty + f, w: t.width ?? 0, h: t.height ?? 0 }];
  });
}

export async function textOf(pdf: PdfFile): Promise<Piece[][]> {
  const pages: Piece[][] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    pages.push(piecesOf((await page.getTextContent()).items, page.getViewport({ scale: 1 })));
    page.cleanup();
  }
  return pages;
}
