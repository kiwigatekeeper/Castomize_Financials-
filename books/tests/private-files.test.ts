/**
 * Runs only on your own computer, when your real workbooks sit in private/
 * (that folder is ignored by Git, so CI and GitHub never see them).
 * It checks the importers against the workbooks' OWN totals: no company
 * figures are written in this file.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readXlsx } from '../src/import/xlsx';
import { importFinancialStatements, looksLikeFinancialStatements } from '../src/import/financial-statements';
import { importManagementPack, looksLikeManagementPack } from '../src/import/management-pack';
import { crossChecks, historicalChecks, packChecks } from '../src/reporting/checks';

const dir = join(process.cwd(), 'private');
const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.xlsx')) : [];
const books = files.map((f) => ({ name: f, wb: readXlsx(new Uint8Array(readFileSync(join(dir, f)))) }));
const fsBook = books.find((b) => looksLikeFinancialStatements(b.wb));
const packBook = books.find((b) => looksLikeManagementPack(b.wb));

describe.skipIf(!fsBook)('your financial statements workbook', () => {
  it('imports and passes every self-consistency check except known source issues', () => {
    const set = importFinancialStatements(fsBook!.wb, fsBook!.name);
    expect(set.periods.length).toBeGreaterThan(0);
    const checks = historicalChecks(set);
    if (process.env.SHOW_CHECKS) for (const c of checks) console.log(c.level.padEnd(5), c.title, '|', c.detail.replace(/\n/g, ' / '));
    expect(checks.filter((c) => c.level === 'error')).toEqual([]);
  });
});

describe.skipIf(!packBook)('your management pack workbook', () => {
  it('rebuilds the YTD and projection totals exactly', () => {
    const pack = importManagementPack(packBook!.wb, packBook!.name);
    const checks = packChecks(pack);
    if (process.env.SHOW_CHECKS) for (const c of checks) console.log(c.level.padEnd(5), c.title, '|', c.detail.replace(/\n/g, ' / '));
    expect(checks.filter((c) => c.level === 'error')).toEqual([]);
    expect(checks.filter((c) => c.level === 'ok').length).toBeGreaterThanOrEqual(6);
  });
});

describe.skipIf(!fsBook || !packBook)('both workbooks together', () => {
  it('runs the cross-file checks', () => {
    const set = importFinancialStatements(fsBook!.wb, fsBook!.name);
    const pack = importManagementPack(packBook!.wb, packBook!.name);
    const checks = crossChecks(set, pack);
    if (process.env.SHOW_CHECKS) for (const c of checks) console.log(c.level.padEnd(5), c.title, '|', c.detail);
    expect(checks.length).toBeGreaterThan(0);
  });
});
