/**
 * Writes figures.json, the figures published with the site. Everyone can read them.
 *
 *   node tools/publish-figures.ts <backup.json> <figures.json>
 *
 * The backup comes from Data & settings → Download backup. What History keeps for
 * Undo is left out: it holds older versions of the figures.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const [from, to] = process.argv.slice(2);
if (!from || !to) throw new Error('Usage: node tools/publish-figures.ts <backup.json> <figures.json>');

const backup = JSON.parse(readFileSync(from, 'utf8'));
if (backup?.format !== 'books-backup' || backup.formatVersion !== 1 || !backup.state) throw new Error(`${from} is not a Financials backup.`);

const figures = {
  ...backup,
  exportedAt: new Date().toISOString(),
  state: { ...backup.state, packImported: null, layouts: [] },
  log: backup.log.map((e: { at: string; kind: string; summary: string }) => ({ at: e.at, kind: e.kind, summary: e.summary })),
};
writeFileSync(to, `${JSON.stringify(figures, null, 1)}\n`);
console.log(`Written: ${to} (${Math.round(readFileSync(to).length / 1024)} KB)`);
