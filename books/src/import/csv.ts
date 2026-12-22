/**
 * Reads CSV text into rows of cells. Handles quoted cells (with commas, line
 * breaks and doubled quotes inside), a byte-order mark, and files separated by
 * semicolons or tabs, as European and some bank exports are.
 */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const delimiter = guessDelimiter(src);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"' && cell === '') quoted = true;
    else if (ch === delimiter) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      rows.push(row); row = [];
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  // Drop fully empty lines at the end.
  while (rows.length && rows.at(-1)!.every((c) => c.trim() === '')) rows.pop();
  return rows;
}

/** The separator used most consistently in the first lines (outside quotes). */
function guessDelimiter(text: string): string {
  const sample = text.split(/\r?\n/).slice(0, 15).filter((l) => l.trim());
  let best = ',';
  let bestScore = -1;
  for (const d of [',', ';', '\t', '|']) {
    const counts = sample.map((l) => l.replace(/"[^"]*"/g, '').split(d).length - 1);
    const used = counts.filter((c) => c > 0);
    const lines = used.length;
    // A real separator appears on every line, the same number of times.
    const steady = used.every((c) => c === used[0]) ? 50 : 0;
    const score = lines * 10 + steady + Math.min(...used, 99);
    if (lines > 0 && score > bestScore) { best = d; bestScore = score; }
  }
  return best;
}
