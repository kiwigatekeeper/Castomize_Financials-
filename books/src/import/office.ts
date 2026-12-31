import { strFromU8, unzipSync } from 'fflate';
import { ClaudeError } from './claude';

/**
 * The text of a PowerPoint or Word file, for an AI to read: words, tables, and
 * the figures behind the charts. Pictures inside are not read, so a deck made of
 * screenshots is better saved as a PDF.
 */

export const isOffice = (name: string) => /\.(pptx|docx)$/i.test(name);

const decode = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(+n)).replace(/&#x([\da-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, '&');

/** The words of a piece of XML, one line per paragraph. `ns` is "a" in PowerPoint and "w" in Word. */
const paragraphs = (xml: string, ns: string): string[] => [...xml.matchAll(new RegExp(`<${ns}:p[ >][\\s\\S]*?</${ns}:p>`, 'g'))].map(([p]) =>
  [...p.matchAll(new RegExp(`<${ns}:t(?: [^>]*)?>([^<]*)</${ns}:t>|<${ns}:(?:tab|br)\\b[^>]*/>`, 'g'))].map((m) => (m[1] === undefined ? ' ' : decode(m[1]))).join('').trim()).filter(Boolean);

/** Tables keep their rows and columns, with " | " between the cells. */
function textOf(xml: string, ns: string): string {
  const out: string[] = [];
  let at = 0;
  for (const t of xml.matchAll(new RegExp(`<${ns}:tbl>[\\s\\S]*?</${ns}:tbl>`, 'g'))) {
    out.push(...paragraphs(xml.slice(at, t.index), ns));
    for (const [row] of t[0].matchAll(new RegExp(`<${ns}:tr[ >][\\s\\S]*?</${ns}:tr>`, 'g'))) {
      out.push([...row.matchAll(new RegExp(`<${ns}:tc[ >][\\s\\S]*?</${ns}:tc>`, 'g'))].map(([c]) => paragraphs(c, ns).join(' ')).join(' | '));
    }
    at = t.index + t[0].length;
  }
  out.push(...paragraphs(xml.slice(at), ns));
  return out.join('\n');
}

/** A chart's own figures: one line per series. */
function chartText(xml: string): string {
  const points = (part: string | undefined) => [...(part ?? '').matchAll(/<c:pt idx="\d+"[^>]*>[\s\S]*?<c:v>([^<]*)<\/c:v>/g)].map((m) => decode(m[1]!));
  return [...xml.matchAll(/<c:ser>[\s\S]*?<\/c:ser>/g)].map(([s]) => {
    const name = points(/<c:tx>[\s\S]*?<\/c:tx>/.exec(s)?.[0])[0] ?? 'Series';
    const labels = points(/<c:cat>[\s\S]*?<\/c:cat>/.exec(s)?.[0]);
    const values = points(/<c:val>[\s\S]*?<\/c:val>/.exec(s)?.[0]);
    return values.length ? `Chart "${name}": ${values.map((v, i) => `${labels[i] ?? i + 1} = ${Number.isFinite(Number(v)) ? Number(Number(v).toPrecision(12)) : v}`).join('; ')}` : '';
  }).filter(Boolean).join('\n');
}

export function officePages(bytes: Uint8Array, name: string): string[] {
  let files: Record<string, Uint8Array>;
  try { files = unzipSync(bytes, { filter: (f) => /\.(xml|rels)$/.test(f.name) && f.originalSize < 40_000_000 }); } catch {
    throw new ClaudeError('This file could not be opened. It may be damaged or locked with a password: save a new copy, or save it as a PDF.');
  }
  const read = (path: string) => (files[path] ? strFromU8(files[path]) : '');
  if (/\.docx$/i.test(name)) {
    const text = textOf(read('word/document.xml'), 'w');
    if (!text) throw new ClaudeError('There is no text in this Word file. If it holds pictures, save it as a PDF and drop that.');
    // Cut into parts of a readable length, between two lines.
    const parts = [''];
    for (const line of text.split('\n')) { if (parts.at(-1)!.length + line.length > 12_000) parts.push(''); parts[parts.length - 1] += `${line}\n`; }
    return parts;
  }
  const links = (path: string) => new Map([...read(path).matchAll(/<Relationship [^>]*>/g)].map(([r]) => [/Id="([^"]*)"/.exec(r)?.[1] ?? '', /Target="([^"]*)"/.exec(r)?.[1] ?? '']));
  const inOrder = links('ppt/_rels/presentation.xml.rels');
  const slides = [...read('ppt/presentation.xml').matchAll(/<p:sldId [^>]*r:id="([^"]*)"/g)].map((m) => inOrder.get(m[1]!)).filter((t): t is string => Boolean(t));
  const pages = slides.map((target) => {
    const file = target.split('/').at(-1)!;
    const charts = [...links(`ppt/slides/_rels/${file}.rels`).values()].filter((t) => /charts\/chart[^/]*\.xml$/.test(t)).map((t) => chartText(read(`ppt/charts/${t.split('/').at(-1)!}`)));
    return [textOf(read(`ppt/slides/${file}`), 'a'), ...charts].filter(Boolean).join('\n');
  });
  if (!pages.some((p) => /\d/.test(p))) throw new ClaudeError('No text with figures was found in these slides. If they are pictures, save the deck as a PDF and drop that.');
  return pages;
}
