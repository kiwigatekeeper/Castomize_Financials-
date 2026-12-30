import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Plugin } from 'vite';

/**
 * The copy that runs inside Claude (npm run build:claude → dist-claude/).
 *
 * It is the same app: only the files that have a "*.claude.ts" next to them are
 * swapped (where figures are kept, how files are read, questions and downloads,
 * and the sentences about them). The normal build never sees those files.
 */
export function claudeVariant(): Plugin[] {
  const swap: Plugin = {
    name: 'claude-variant',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!importer || !source.startsWith('.')) return null;
      const found = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (!found || !found.id.endsWith('.ts') || found.id.endsWith('.claude.ts')) return null;
      const twin = found.id.replace(/\.ts$/, '.claude.ts');
      return existsSync(twin) ? twin : null;
    },
    transformIndexHtml(html) {
      return html
        .replace('<!doctype html>', '<!DOCTYPE html>')
        .replace('<title>Financials</title>', `<title>Financials</title>\n    <meta name="claude:search" content="${SEARCH}" />`)
        .replace(/\s*<link rel="icon"[^>]*>/, '')
        .replace('This app needs JavaScript. Your numbers stay in this browser.', 'This app needs JavaScript.');
    },
  };
  return [swap];
}

/** Puts pdf.js (Mozilla, Apache 2.0) beside the page, in pdf/. It is only loaded when someone opens a PDF. */
export function pdfFiles(): Plugin {
  return {
    name: 'pdf-files',
    generateBundle() {
      const root = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
      const emit = (fileName: string, source: string | Uint8Array) => this.emitFile({ type: 'asset', fileName: `pdf/${fileName}`, source });
      // Renamed to .js, which every web server announces as a script.
      for (const f of ['pdf.min', 'pdf.worker.min']) emit(`${f}.js`, readFileSync(join(root, 'legacy/build', `${f}.mjs`)));
      // Kept as text in three files, each fetched only when a PDF needs it.
      const gather = (dir: string, keep: (f: string) => boolean) => JSON.stringify(Object.fromEntries(
        readdirSync(join(root, dir)).filter(keep).map((f) => [f, readFileSync(join(root, dir, f)).toString('base64')])));
      emit('cmaps.json', gather('cmaps', (f) => f.endsWith('.bcmap')));
      emit('fonts.json', gather('standard_fonts', (f) => /\.(pfb|ttf)$/.test(f)));
      emit('decoders.json', gather('wasm', (f) => /^(jbig2|openjpeg|qcms_bg)\.wasm$/.test(f)));
      for (const f of ['jbig2_nowasm_fallback.js', 'openjpeg_nowasm_fallback.js']) emit(`decoders/${f}`, readFileSync(join(root, 'wasm', f)));
      emit('LICENSE.txt', readFileSync(join(root, 'LICENSE')));
    },
  };
}

const SEARCH = 'A company finance app: snapshot, financial statements, year to date, outlook, monthly tracker, pipeline, ledger, bills and receipts. '
  + 'Import spreadsheets, or let Claude read bank statements, receipts and other PDFs or photos, check the lines, then fill the monthly tracker. '
  + 'Bold outlines, yellow and pastel sections, a coloured menu on the right. Also: bookkeeping, accounting software, investor reporting, cash runway.';
