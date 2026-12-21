import { makeXlsx } from './make-xlsx';

/**
 * An imaginary company's investor-reporting workbook, laid out like the real one
 * (Inputs, YTD, projection, Monthly Actuals, Pipeline). All figures are invented.
 */
export function samplePackWorkbook(): Uint8Array {
  return makeXlsx({
    Inputs: {
      B6: 'Company', C6: 'Acme Casts',
      B7: 'Currency', C7: 'S$',
      B8: 'Fiscal year', C8: 2026,
      B9: 'YTD months elapsed', C9: 6,
      B12: 'Months in next quarter', C12: 3,
      B15: 'Cash balance at end of YTD period',
      B20: 'KPI', C20: 'YTD Actual', D20: 'Next Q Target', E20: 'Unit',
      B21: 'Units shipped (casts)', E21: 'units',
      B22: 'Units on order (committed POs)', C22: 100, D22: 300, E22: 'units',
      B23: 'Pipeline: signed & ordered value', C23: 50000, E23: 'S$',
      B29: 'Revenue line', C29: 'Type',
      B30: 'Sales', C30: 'Commercial',
      B31: 'Grant Revenue', C31: 'Grant',
      B37: 'Cost line', C37: 'Category', D37: 'One-time cost? (Y/N)',
      B38: 'Cost of Goods Sold', C38: 'Direct Costs', D38: 'N',
      B39: 'Salary', C39: 'People', D39: 'N',
      B40: 'Legal expenses', C40: 'Professional & Compliance', D40: 'Y',
      B60: 'COGS as % of sales', C60: 0.5,
      B63: '5. Targets',
      B64: 'FY2025 commercial revenue (S$)', C64: 40000,
    },
    'Acme 2026 YTD': {
      B2: 'Revenue', G2: 'S$',
      B4: 'Sales', G4: 60000.1,
      B5: 'Grant Revenue', G5: 30000,
      B6: 'Total Revenue', G6: { f: 'SUM(G4:G5)', v: 90000.1 },
      B8: 'Cost', G8: 'S$',
      B9: 'Cost of Goods Sold', G9: -30000,
      B10: 'Salary', G10: -90000,
      B11: 'Legal expenses', G11: -6000,
      B12: 'Total Costs', G12: { f: 'SUM(G9:G11)', v: -126000 },
      B14: 'Earnings / (Losses) before tax', G14: { f: 'G6+G12', v: -35999.9 },
    },
    'Acme Next Q Projections': {
      B2: 'Revenue', G2: 'S$',
      B4: 'Sales', G4: 40000,
      B5: 'Grant Revenue', G5: 10000,
      B6: 'Total Revenue', G6: { f: 'SUM(G4:G5)', v: 50000 },
      B8: 'Cost', G8: 'S$',
      B9: 'Cost of Goods Sold', G9: { f: '-G4*Inputs!C60', v: -20000 },
      B10: 'Salary', G10: -45000,
      B11: 'Legal expenses', G11: 0,
      B12: 'Total Costs', G12: { f: 'SUM(G9:G11)', v: -65000 },
      B14: 'Earnings / (Losses) before tax', G14: { f: 'G6+G12', v: -15000 },
    },
    'Monthly Actuals': {
      B5: 'S$', C5: 46204, D5: 46235, E5: 46266, // 1 Jul, 1 Aug, 1 Sep 2026
      B6: 'Month status', C6: 'Closed', D6: 'Open', E6: 'Open',
      B9: { f: "'Acme 2026 YTD'!B4", v: 'Sales' }, C9: 12000, D9: 15000,
      B10: { f: "'Acme 2026 YTD'!B5", v: 'Grant Revenue' }, C10: 5000,
      B17: { f: "'Acme 2026 YTD'!B9", v: 'Cost of Goods Sold' }, C17: -6000, D17: -7500,
      B18: { f: "'Acme 2026 YTD'!B10", v: 'Salary' }, C18: -15000, D18: -15000,
      B43: 'Cash balance (month end, S$)', C43: 80000, D43: 70000,
      B44: { f: 'Inputs!B21', v: 'Units shipped (casts)' }, C44: 20, D44: 25,
      B45: { f: 'Inputs!B22', v: 'Units on order (committed POs)' }, C45: 120,
    },
    Pipeline: {
      B5: 'Summary by stage',
      B6: 'Signed agreement', B7: 'Purchase order', B8: 'Enquiry',
      B10: 'Total pipeline',
      B13: 'Market', C13: 'Deal / partner', D13: 'Stage', E13: 'Units', F13: 'Value (S$)', G13: 'Timing', H13: 'Notes',
      B14: 'Atlantis', C14: '2-yr distribution', D14: 'Signed agreement', E14: 1000, F14: 40000, G14: 'Q3 2026',
      B15: 'Utopia', C15: 'Purchase request', D15: 'Purchase order', E15: 200, F15: 10000, G15: 'Q3 2026',
      B16: 'Narnia', C16: 'Interest', D16: 'Enquiry', G16: 'Q4 2026',
    },
  });
}
