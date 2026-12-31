import type { words as siteWords } from './words';

/** The sentences of words.ts, for the copy that runs inside Claude: other place, other facts. */
export const words: typeof siteWords = {
  badge: 'Saved privately',
  badgeTitle: '',
  footer: 'Financials keeps your figures in your own Claude account. Download a backup in Financials, Data & settings.',
  welcomeTitle: 'No numbers yet. Feed me a document!',
  welcomeAction: { label: 'Import a file', href: '#/imports' },
  empty: 'Import a document with these figures first.',
  emptyAction: { label: 'Import a file', href: '#/imports' },
  noBills: 'Drop a PDF or a photo on Import a file: it is read, and Financials looks for the bank payment behind it.',
  onlyYears: 'To see this year’s run rate, burn and runway, bring in this year’s figures under Import a file: a P&L for the year so far, or a bank statement.',
  welcome: 'Load your financial statements and your YTD / projections workbook, or bring everything over from the other site: download a backup there, then restore it here under Data & settings.',
  drop: 'Financial statements and the YTD / projections workbook are read inside this page. Any other file goes to Import a file.',
  backup: 'Your financials are kept in your own Claude account, for this page only. Anyone who signs in to that account can open them. Download a backup regularly and keep it somewhere safe and private (it contains all your figures).',
  restore: 'Restoring replaces every figure saved here with the backup.',
  erase: 'Erase every figure, journal and setting saved here. Download a backup first.',
  eraseAsk: 'This erases everything saved here, on all your devices.',
  reportButton: 'Download the report',
  reportNote: 'You get one file. Open it: it offers to print, and “Save as PDF” as the destination makes the PDF. Statements print upright; wide tables print sideways.',
  sentTo: () => 'read by Claude, on your Claude plan',
  importFree: '',
  importReady: () => 'Excel, CSV and PDF files are read here, in this page. Scans and photos are read by Claude on your Claude plan, after you press Read it with Claude. No API key is needed.',
  importNotReady: 'Excel, CSV and PDF files are read here, in this page.',
  withKey: null,
  matchNotReady: ['Choose a line for each payment below. Claude cannot be reached from this view to propose them.', '', ''],
  matchSends: () => 'Claude receives these payments (description, date, amount) and the names of your tracker’s lines, on your Claude plan. The figures in your tracker are not sent. You can also choose every line by hand.',
  changeModel: null,
  openFailed: (why) => (why === 'signed out'
    ? 'Sign in to Claude to open your financials, then reload this page. Your figures are kept in your own Claude account.'
    : `Your saved figures could not be opened (${why}). Nothing was changed. Check the internet connection and reload the page.`),
};
