import { makeXlsx, type FakeCell } from './make-xlsx';

/**
 * An imaginary company's financial-statements workbook, two years, laid out like
 * the real one (Hist_Data, Income Statement, Balance Sheet, Cash Flow Statement, Flags).
 * FY25 contains a deliberate prior-period adjustment of 500, and a cash flow that
 * misses S$500 of director funding, so the checks have something to find.
 */
export function sampleStatementsWorkbook(): Uint8Array {
  const row = (r: number, label: string, cat: string, a: number, b: number): Record<string, FakeCell> =>
    ({ [`B${r}`]: label, [`C${r}`]: cat, [`D${r}`]: a, [`E${r}`]: b });
  return makeXlsx({
    Hist_Data: {
      B2: 'Imaginary Pte. Ltd.',
      B6: 'Line item (per Detailed P&L)', C6: 'IB category', D6: 'FY24A', E6: 'FY25A', I6: 'Flag',
      D7: 'Reported', E7: 'Reported',
      D8: 45657, E8: 46022,
      ...row(10, 'Revenue', 'Revenue', 1000, 5000),
      ...row(11, 'Cost of sales', 'Cost of sales', 0, -2000),
      ...row(12, 'Grant received', 'Government grants', 3000, 1000),
      ...row(13, 'Wages', 'Staff costs', -4000, -6000),
      ...row(14, 'Rental', 'Rent & utilities', -500, -500),
      B20: 'Profit / (loss) before tax – sum of line items', D20: { f: 'SUM(D10:D14)', v: -500 }, E20: { f: 'SUM(E10:E14)', v: -2500 },
      B21: 'Profit / (loss) before tax – per filed statements', D21: -500, E21: -2500,
    },
    'Income Statement': {
      B5: 'S$', D5: 'FY24A', E5: 'FY25A',
      B7: 'Months in period', D7: 12, E7: 12,
      B9: 'Revenue', D9: 1000, E9: 5000,
      B12: 'Gross profit', D12: 1000, E12: 3000,
      B34: 'Profit / (loss) before tax', D34: -500, E34: -2500,
      B35: 'Income tax expense', D35: 0, E35: 0,
      B36: 'Net income / (loss)', D36: -500, E36: -2500,
      B41: 'Key operating metrics',
    },
    'Balance Sheet': {
      B5: 'S$', D5: 'FY24A', E5: 'FY25A', I5: 'Flag',
      B8: 'Assets',
      B9: 'Cash and cash equivalents', D9: 2000, E9: 1000,
      B10: 'Trade receivables', D10: 300, E10: 300,
      B13: 'Total current assets', D13: 2300, E13: 1300,
      B14: 'Plant & equipment, net', D14: 0, E14: 500, I14: 'F1',
      B15: 'Total non-current assets', D15: 0, E15: 500,
      B16: 'Total assets', D16: 2300, E16: 1800,
      B18: 'Liabilities',
      B19: 'Amounts due to directors', D19: 2700, E19: 4200,
      B24: 'Total current liabilities', D24: 2700, E24: 4200,
      B26: 'Total liabilities', D26: 2700, E26: 4200,
      B28: 'Equity',
      B29: 'Share capital', D29: 100, E29: 100,
      B30: 'Accumulated losses', D30: -500, E30: -2500, // -500 opening, -2500 loss, +500 adjustment
      B31: 'Total equity / (net capital deficiency)', D31: -400, E31: -2400,
      B32: 'Total liabilities & equity', D32: 2300, E32: 1800,
      B34: 'Check: assets less liabilities & equity (should be –)', D34: 0, E34: 0,
    },
    'Cash Flow Statement': {
      B5: 'S$', D5: 'FY24A', E5: 'FY25A',
      B8: 'Operating activities',
      B9: 'Net income / (loss)', D9: -500, E9: -2500,
      B11: '(Increase) / decrease in trade receivables', D11: -300, E11: 0,
      B14: 'Cash flow from operating activities', D14: -800, E14: -2500,
      B16: 'Investing activities',
      B17: 'Capital expenditure (purchase of P&E)', D17: 0, E17: 0,
      B18: 'Cash flow from investing activities', D18: 0, E18: 0,
      B20: 'Financing activities',
      B21: 'Issuance of share capital', D21: 100, E21: 0,
      B24: 'Increase / (decrease) in amounts due to directors', D24: 2700, E24: 1000,
      B26: 'Cash flow from financing activities', D26: 2800, E26: 1000,
      B28: 'Net change in cash', D28: 2000, E28: -1500,
      B29: 'Opening cash', D29: 0, E29: 2000,
      B30: 'Closing cash (derived)', D30: 2000, E30: 500,
      B34: 'Cash flow metrics',
    },
    Flags: {
      C2: 'Issue', D2: 'What happened', E2: 'S$ amount', F2: 'Where to check (source)',
      B3: 'F1', C3: 'Equipment appeared without a purchase', D3: 'Equipment of 500 shows up with no cash paid.', E3: 500, F3: 'Note 4',
    },
  });
}
