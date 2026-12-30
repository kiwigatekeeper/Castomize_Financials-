/**
 * The two typefaces of the Castomize sites, bundled inside the page.
 * Fredoka (headings, numbers, buttons) and Montserrat (text) are both
 * open-source (SIL Open Font License). They are embedded in the built page,
 * so nothing is downloaded from a font service.
 */
import fredoka500 from '@fontsource/fredoka/files/fredoka-latin-500-normal.woff2';
import fredoka700 from '@fontsource/fredoka/files/fredoka-latin-700-normal.woff2';
import montserrat400 from '@fontsource/montserrat/files/montserrat-latin-400-normal.woff2';
import montserrat600 from '@fontsource/montserrat/files/montserrat-latin-600-normal.woff2';

export const FACES: [family: string, url: string, weight: string][] = [
  ['Fredoka', fredoka500, '500'],
  ['Fredoka', fredoka700, '700'],
  ['Montserrat', montserrat400, '400'],
  ['Montserrat', montserrat600, '600'],
];

/** Loads the fonts; never waits more than a second, and falls back to system fonts on any problem. */
export async function loadFonts(): Promise<void> {
  if (typeof FontFace === 'undefined' || !document.fonts) return;
  const all = Promise.all(FACES.map(async ([family, url, weight]) => {
    try {
      const face = new FontFace(family, `url(${url}) format('woff2')`, { weight, style: 'normal', display: 'swap' });
      document.fonts.add(await face.load());
    } catch {
      // System fonts take over.
    }
  }));
  await Promise.race([all, new Promise((resolve) => setTimeout(resolve, 1000))]);
}
