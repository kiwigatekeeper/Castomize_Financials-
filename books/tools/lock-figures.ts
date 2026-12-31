/**
 * Writes figures.json, the locked figures published with the site.
 *
 *   node tools/lock-figures.ts <backup.json> <figures.json> [setup-code.txt]
 *
 * The backup comes from Data & settings → Download backup. The setup code is
 * needed the first time, and after a change of password; later updates reuse the
 * lock already in figures.json. The password itself is never needed here.
 *
 * What History keeps for Undo is left out: it holds older versions of the figures.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { isFiguresFile, lockFromCode, seal, type FiguresFile } from '../src/store/lock.ts';

const [from, to, codeFile] = process.argv.slice(2);
if (!from || !to) throw new Error('Usage: node tools/lock-figures.ts <backup.json> <figures.json> [setup-code.txt]');

const backup = JSON.parse(readFileSync(from, 'utf8'));
if (backup?.format !== 'books-backup' || backup.formatVersion !== 1 || !backup.state) throw new Error(`${from} is not a Financials backup.`);

let lock = null;
if (codeFile) lock = lockFromCode(readFileSync(codeFile, 'utf8'));
else if (existsSync(to)) {
  const before: unknown = JSON.parse(readFileSync(to, 'utf8'));
  if (isFiguresFile(before)) lock = before.lock;
}
if (!lock) throw new Error('No lock yet: give the setup code made on the site.');

const figures = {
  ...backup,
  exportedAt: new Date().toISOString(),
  state: { ...backup.state, packImported: null, layouts: [] },
  log: backup.log.map((e: { at: string; kind: string; summary: string }) => ({ at: e.at, kind: e.kind, summary: e.summary })),
};
const file: FiguresFile = { format: 'financials-figures', v: 1, lock, box: await seal(lock, JSON.stringify(figures)) };
writeFileSync(to, `${JSON.stringify(file, null, 1)}\n`);
console.log(`Locked: ${to} (${Math.round(readFileSync(to).length / 1024)} KB)`);
