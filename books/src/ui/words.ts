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
  sentTo: 'sent to Anthropic, with your key',
  importReady: (model: string, key: string) => `Excel, CSV and PDF files are read here, in your browser. Scans and photos are read by ${model} with your key (${key}), after you press Send to Claude. Change it under Data & settings.`,
  importNotReady: 'Excel, CSV and PDF files are read here, in your browser, and are not sent anywhere. For a bank statement, use the PDF downloaded from your bank: scans and photos hold no text to read.',
  /** Offered, never needed: shown when a file cannot be read here. Null where there is no key to add. */
  withKey: ['Claude can read scans and photos too, with your own paid API key. You can add one under ', 'Data & settings', '.'] as readonly [string, string, string] | null,
  matchNotReady: ['Choose a line for each payment below. Your choices are remembered: next time, payments to the same company are filled in for you.', '', ''] as readonly [string, string, string],
  matchSends: 'Sends these payments (description, date, amount) and the names of your tracker’s lines to Anthropic, with your key. The figures in your tracker are not sent. You can also choose every line by hand.',
  /** Shown next to "Send to Claude"; null where there is no model to choose. */
  changeModel: 'Change the model' as string | null,
  openFailed: (why: string) => `Could not open the local database: ${why}. Private browsing windows sometimes block it.`,
};
