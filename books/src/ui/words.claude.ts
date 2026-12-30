import type { words as siteWords } from './words';

/** The sentences of words.ts, for the copy that runs inside Claude: other place, other facts. */
export const words: typeof siteWords = {
  badge: 'Saved privately',
  badgeTitle: '',
  footer: 'Financials keeps your figures in your own Claude account. Download a backup in Financials, Data & settings.',
  welcome: 'Load your financial statements and your YTD / projections workbook, or bring everything over from the other site: download a backup there, then restore it here under Data & settings.',
  drop: 'Financial statements and the YTD / projections workbook are read inside this page. Any other file goes to Import a file.',
  backup: 'Your financials are kept in your own Claude account, for this page only. Anyone who signs in to that account can open them. Download a backup regularly and keep it somewhere safe and private (it contains all your figures).',
  restore: 'Restoring replaces every figure saved here with the backup.',
  erase: 'Erase every figure, journal and setting saved here. Download a backup first.',
  eraseAsk: 'This erases everything saved here, on all your devices.',
  reportButton: 'Download the report',
  reportNote: 'You get one file. Open it: it offers to print, and “Save as PDF” as the destination makes the PDF. Statements print upright; wide tables print sideways.',
  noReader: 'This file is a PDF or a picture. Claude reads those, but it cannot be reached from this view.',
  sentTo: 'read by Claude, on your Claude plan',
  importReady: () => 'Excel and CSV files are read here, in this page. PDFs and photos are read by Claude on your Claude plan, after you press Send to Claude. No API key is needed.',
  importNotReady: 'Excel and CSV files are read here, in this page.',
  matchNotReady: ['Choose a line for each payment below. Claude cannot be reached from this view to propose them.', '', ''],
  matchSends: 'Claude receives these payments (description, date, amount) and the names of your tracker’s lines, on your Claude plan. The figures in your tracker are not sent. You can also choose every line by hand.',
  changeModel: null,
  openFailed: (why) => (why === 'signed out'
    ? 'Sign in to Claude to open your financials, then reload this page. Your figures are kept in your own Claude account.'
    : `Your saved figures could not be opened (${why}). Nothing was changed. Check the internet connection and reload the page.`),
};
