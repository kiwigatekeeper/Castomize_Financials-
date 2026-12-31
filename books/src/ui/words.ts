/**
 * The sentences that say where the figures are and who reads the files. They
 * must stay true, so the copy that runs inside Claude has its own ("words.claude.ts").
 */
export const words = {
  badge: 'Only on this computer',
  badgeTitle: 'These figures are stored only in this browser.',
  footer: 'Financials keeps your figures in this browser only. Download a backup in Financials, Data & settings.',
  welcomeTitle: 'No figures here yet',
  welcome: 'They appear once they are published with the site. If you prepare them, start by creating the password that protects them.',
  welcomeAction: { label: 'Create the password', href: '#/data' },
  /** Said by a section with nothing in it. */
  empty: 'This section fills in when a document with these figures is added.',
  emptyAction: undefined as { label: string; href: string } | undefined,
  noBills: 'They appear here once they are added, with the bank payment behind each of them.',
  onlyYears: 'This year’s run rate, burn and runway appear once this year’s figures are added: a P&L for the year so far, or a bank statement.',
  drop: 'Financial statements and the YTD / projections workbook are read inside this browser and never uploaded. Any other file goes to Import a file.',
  backup: 'Your financials live only in this browser. Download a backup regularly and keep it somewhere safe and private (it contains all your figures).',
  restore: 'Restoring replaces everything in this browser with the backup.',
  erase: 'Erase every figure, journal and setting from this browser. Download a backup first.',
  eraseAsk: 'This erases everything stored in this browser.',
  reportButton: 'Download PDF',
  reportNote: 'Download PDF opens your browser’s print window. Choose “Save as PDF” as the destination. Statements print upright; wide tables print sideways.',
  /** `who` is the AI that will read the file. */
  sentTo: (who: 'free' | 'claude'): string => (who === 'claude' ? 'sent to Anthropic, with your key' : 'sent to OpenRouter, which passes it to Google’s free Gemma 4. Google is listed as keeping it for up to 55 days and not training on it'),
  importFree: 'Excel, CSV and bank PDFs are read here, in your browser. Other documents are read by Gemma 4 (free, through OpenRouter), after you press the button that says so.',
  importReady: (model: string, key: string) => `Excel, CSV and PDF files are read here, in your browser. Scans and photos are read by ${model} with your key (${key}), after you press the button that says so. Change it under Data & settings.`,
  importNotReady: 'Excel, CSV and PDF files are read here, in your browser, and are not sent anywhere. For a bank statement, use the PDF downloaded from your bank. For scans, reports and investor decks, connect the free AI below.',
  /** Offered, never needed: shown when a file cannot be read here. Null where there is no key to add. */
  withKey: ['Claude can read scans and photos too, with your own paid API key. You can add one under ', 'Data & settings', '.'] as readonly [string, string, string] | null,
  matchNotReady: ['Choose a line for each payment below. Your choices are remembered: next time, payments to the same company are filled in for you.', '', ''] as readonly [string, string, string],
  matchSends: (who: 'free' | 'claude'): string => `Sends these payments (description, date, amount) and the names of your tracker’s lines to ${who === 'claude' ? 'Anthropic, with your key' : 'Google’s free Gemma 4, through OpenRouter'}. The figures in your tracker are not sent. You can also choose every line by hand.`,
  /** Shown next to "Read it with Claude"; null where there is no model to choose. */
  changeModel: 'Change the model' as string | null,
  openFailed: (why: string) => `Could not open the local database: ${why}. Private browsing windows sometimes block it.`,
};
