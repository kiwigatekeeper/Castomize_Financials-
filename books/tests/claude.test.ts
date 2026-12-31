import { describe, expect, it } from 'vitest';
import { readTable, readTransactions } from '../src/import/any';
import {
  API_VERSION, buildRequest, ClaudeError, costText, errorText, READ_SCHEMA, readReply, requestHeaders, StreamReader, TX_COLUMNS,
} from '../src/import/claude';

const sse = (events: Record<string, unknown>[]) => events.map((e) => `event: ${String(e.type)}\ndata: ${JSON.stringify(e)}\n\n`).join('');

function streamOf(json: string, stopReason = 'end_turn') {
  return sse([
    { type: 'message_start', message: { usage: { input_tokens: 4200, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'ping' },
    { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: json.slice(0, 40) } },
    { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: json.slice(40) } },
    { type: 'content_block_stop', index: 1 },
    { type: 'message_delta', delta: { stop_reason: stopReason }, usage: { output_tokens: 900 } },
    { type: 'message_stop' },
  ]);
}

const statement = {
  kind: 'transactions', title: 'DBS business account', currency: 'sgd', notes: '',
  columns: TX_COLUMNS,
  rows: [
    ['2026-11-02', 'GIRO OFFICE RENT', '', '', '3500.00', '416500.00'],
    ['2026-11-08', 'INVOICE 1042 ACME HOSPITAL', '', '12800.00', '', '429300.00'],
    ['', '', '', '', '', ''],
  ],
};

describe('the request', () => {
  it('sends a PDF as a document and a picture as an image, asking for the table schema', () => {
    const pdf = buildRequest('claude-sonnet-5-6', { name: 'nov.pdf', mediaType: 'application/pdf', base64: 'JVBERi0=' }) as any;
    expect(pdf.model).toBe('claude-sonnet-5-6');
    expect(pdf.stream).toBe(true);
    expect(pdf.messages[0].content[0]).toEqual({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'JVBERi0=' } });
    expect(pdf.output_config.format).toEqual({ type: 'json_schema', schema: READ_SCHEMA });
    // Version 2026-10-21 refuses sampling parameters, and the 5.6 models refuse forced tool calls.
    for (const k of ['temperature', 'top_p', 'top_k', 'tool_choice', 'tools']) expect(pdf).not.toHaveProperty(k);
    const img = buildRequest('claude-haiku-5-5', { name: 'r.jpg', mediaType: 'image/jpeg', base64: '/9j/' }) as any;
    expect(img.messages[0].content[0].type).toBe('image');
  });

  it('sends the version, the key and the browser header', () => {
    const h = requestHeaders('sk-ant-test');
    expect(h['anthropic-version']).toBe(API_VERSION);
    expect(API_VERSION).toBe('2026-10-21');
    expect(h['x-api-key']).toBe('sk-ant-test');
    expect(h['anthropic-dangerous-direct-browser-access']).toBe('true');
  });

  it('keeps every property required and closed, as structured outputs ask', () => {
    expect([...READ_SCHEMA.required].sort()).toEqual(Object.keys(READ_SCHEMA.properties).sort());
    expect(READ_SCHEMA.additionalProperties).toBe(false);
  });
});

describe('the streamed answer', () => {
  it('rebuilds the text even when events are cut in odd places, skipping thinking', () => {
    const json = JSON.stringify(statement);
    const raw = streamOf(json);
    const r = new StreamReader();
    for (let i = 0; i < raw.length; i += 7) r.push(raw.slice(i, i + 7));
    const res = r.result();
    expect(res.text).toBe(json);
    expect(res.stopReason).toBe('end_turn');
    expect(res.inputTokens).toBe(4200);
    expect(res.outputTokens).toBe(900);
    expect(r.written).toBe(json.length);
  });

  it('turns an error event into a plain message', () => {
    const r = new StreamReader();
    expect(() => r.push(sse([{ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }]))).toThrow(/busy/);
  });
});

describe('from the answer to a table', () => {
  it('reads a statement into lines with money in and money out', () => {
    const read = readReply({ text: JSON.stringify(statement), stopReason: 'end_turn', inputTokens: 1, outputTokens: 1 });
    expect(read.kind).toBe('transactions');
    expect(read.currency).toBe('SGD');
    expect(read.grid.rows).toHaveLength(3); // the empty row is dropped
    const { rows, skipped } = readTransactions(read.grid, 0, ['date', 'description', 'category', 'in', 'out', 'balance'], true);
    expect(skipped).toBe(0);
    expect(rows.map((t) => [t.date, Number(t.amount)])).toEqual([['2026-11-02', -3500], ['2026-11-08', 12800]]);
    expect(Number(rows[1]!.balance)).toBe(429300);
  });

  it('reads another company P&L into lines by period', () => {
    const pnl = {
      kind: 'table', title: 'Acme P&L', currency: null, notes: 'Notes page left out.',
      columns: ['Line', 'FY2024', 'FY2025'],
      rows: [['Revenue', '1200000', '1710000'], ['Cost of sales', '-480000', '-650000'], ['Operating expenses'], ['Gross profit', '720000', '1060000']],
    };
    const read = readReply({ text: JSON.stringify(pnl), stopReason: 'end_turn', inputTokens: 1, outputTokens: 1 });
    expect(read.currency).toBeNull();
    expect(read.notes).toBe('Notes page left out.');
    const t = readTable(read.grid, 0, 0, [1, 2]);
    expect(t.periods.map((p) => p.label)).toEqual(['FY2024', 'FY2025']);
    expect(t.lines.map((l) => l.label)).toEqual(['Revenue', 'Cost of sales', 'Gross profit']);
    expect(Number(t.lines[1]!.values.p1)).toBe(-650000);
    expect(t.skipped).toBe(1);
  });

  it('explains each way an answer can fall short', () => {
    const r = (stopReason: string, text = '{}') => () => readReply({ text, stopReason, inputTokens: 0, outputTokens: 0 });
    expect(r('max_tokens')).toThrow(/too long/);
    expect(r('schema_enforcement_failed')).toThrow(/could not put this document into a table/);
    expect(r('refusal')).toThrow(/declined/);
    expect(r('end_turn', 'not json')).toThrow(ClaudeError);
    expect(r('end_turn', JSON.stringify({ ...statement, rows: [] }))).toThrow(/no figures/i);
  });
});

describe('cost and errors', () => {
  it('gives the list-price cost when the model has one', () => {
    expect(costText('claude-sonnet-5-6', 10_000, 2_000)).toBe('about US$0.04');
    expect(costText('claude-sonnet-5-6', 100, 10)).toBe('less than US$0.01');
    expect(costText('claude-haiku-5-5', 10_000, 2_000)).toBeNull();
  });

  it('words the common refusals', () => {
    expect(errorText(401)).toMatch(/key was refused/);
    expect(errorText(429, 'rate_limit_error', 'slow down')).toMatch(/slow down/);
    expect(errorText(529)).toMatch(/busy/);
  });
});
