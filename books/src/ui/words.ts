/**
 * The sentences that say where the figures are and who reads the files. They
 * must stay true, so the copy that runs inside Claude has its own ("words.claude.ts").
 */
export const words = {
  badge: 'Only on this computer',
  badgeTitle: 'Your figures are stored only in this browser. A file is sent to Claude only when you press a button that says so.',
  footer: 'Financials keeps your figures in this browser only. Download a backup in Financials, Data & settings.',
  welcome: 'Load your financial statements and your YTD / projections workbook. They are read right here in your browser and never leave this computer.',
  drop: 'Financial statements and the YTD / projections workbook are read inside this browser and never uploaded. Any other file goes to Import a file.',
  backup: 'Your financials live only in this browser. Download a backup regularly and keep it somewhere safe and private (it contains all your figures).',
  restore: 'Restoring replaces everything in this browser with the backup.',
  erase: 'Erase every figure, journal and setting from this browser, and forget the Claude API key. Download a backup first.',
  eraseAsk: 'This erases everything stored in this browser.',
  reportButton: 'Download PDF',
  reportNote: 'Download PDF opens your browser’s print window. Choose “Save as PDF” as the destination. Statements print upright; wide tables print sideways.',
  noReader: 'This file is a PDF or a picture. Financials reads those with Claude, using your own API key. Add the key once, below.',
  sentTo: 'sent to Anthropic, with your key',
  importReady: (model: string, key: string) => `Excel and CSV files are read here, in your browser. PDFs and photos are read by ${model} with your key (${key}), after you press Send to Claude. Change it under Data & settings.`,
  importNotReady: 'Excel and CSV files are read here, in your browser. To read PDFs and photos, add a Claude API key below.',
  matchNotReady: ['Choose a line for each payment below. With a Claude API key, Claude can propose them: add it under ', 'Data & settings', '.'] as readonly [string, string, string],
  matchSends: 'Sends these payments (description, date, amount) and the names of your tracker’s lines to Anthropic, with your key. The figures in your tracker are not sent. You can also choose every line by hand.',
  /** Shown next to "Send to Claude"; null where there is no model to choose. */
  changeModel: 'Change the model' as string | null,
  openFailed: (why: string) => `Could not open the local database: ${why}. Private browsing windows sometimes block it.`,
};
