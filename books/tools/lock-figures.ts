/**
 * Writes figures.json, the locked figures published with the site.
 *
 *   node tools/lock-figures.ts <backup.json> <figures.json> [--new-link <file> <site address>]
 *
 * The backup comes from Data & settings → Download backup. The first time, and
 * to replace a link that went to the wrong person, --new-link makes a private
 * link and writes it in the file given (never commit that file). Later updates
 * reuse the lock already in figures.json, so the link stays the same.
 *
 * What History keeps for Undo is left out: it holds older versions of the figures.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { isFiguresFile, makeLinkKey, makeLock, privateLink, seal, type FiguresFile } from '../src/store/lock.ts';

const [from, to, option, linkFile, address] = process.argv.slice(2);
if (!from || !to || (option && (option !== '--new-link' || !linkFile || !address))) throw new Error('Usage: node tools/lock-figures.ts <backup.json> <figures.json> [--new-link <file> <site address>]');

const backup = JSON.parse(readFileSync(from, 'utf8'));
if (backup?.format !== 'books-backup' || backup.formatVersion !== 1 || !backup.state) throw new Error(`${from} is not a Financials backup.`);

let lock = null;
if (linkFile && address) {
  const key = makeLinkKey();
  lock = await makeLock(key);
  writeFileSync(linkFile, `${privateLink(address, key)}\n`, { mode: 0o600 });
} else if (existsSync(to)) {
  const before: unknown = JSON.parse(readFileSync(to, 'utf8'));
  if (isFiguresFile(before)) lock = before.lock;
}
if (!lock) throw new Error('No lock yet: use --new-link to make the private link.');

const figures = {
  ...backup,
  exportedAt: new Date().toISOString(),
  state: { ...backup.state, packImported: null, layouts: [] },
  log: backup.log.map((e: { at: string; kind: string; summary: string }) => ({ at: e.at, kind: e.kind, summary: e.summary })),
};
const file: FiguresFile = { format: 'financials-figures', v: 1, lock, box: await seal(lock, JSON.stringify(figures)) };
writeFileSync(to, `${JSON.stringify(file, null, 1)}\n`);
console.log(`Locked: ${to} (${Math.round(readFileSync(to).length / 1024)} KB)`);
