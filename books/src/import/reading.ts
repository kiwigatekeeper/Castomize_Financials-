import { claudeSettings } from '../store/claude-settings';
import {
  CLAUDE_TYPES, ClaudeError, matchWithClaude, MAX_IMAGE_BYTES, MAX_IMAGE_EDGE, readWithClaude,
  type ClaudeResult, type LineForClaude, type MatchResult, type PaymentForClaude,
} from './claude';

/**
 * How a file gets read. On the public site it is sent to the Claude API with
 * the person's own key. In the copy that runs inside Claude, "reading.claude.ts"
 * takes the place of this file and uses their Claude plan instead.
 */

export interface ReadCall {
  file: File;
  company?: string;
  signal: AbortSignal;
  /** Characters of answer so far, or a sentence that says what is happening. */
  onProgress: (written: number, stage?: string) => void;
  /** True when the last try was cut by something that passes (a busy service). */
  again?: boolean;
}

function base64Of(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(new Error('The file could not be opened.'));
    r.readAsDataURL(blob);
  });
}

/** Big phone photos are scaled down (the API would do it anyway) so the upload stays small and quick. */
async function prepareImage(file: File, mediaType: string): Promise<{ blob: Blob; mediaType: string }> {
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file); } catch { throw new ClaudeError('This picture could not be opened. Save it as a JPEG or PNG and try again.'); }
  const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height));
  if (scale === 1 && file.size <= MAX_IMAGE_BYTES) { bitmap.close(); return { blob: file, mediaType }; }
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
  if (!blob) throw new ClaudeError('This picture could not be prepared for sending.');
  return { blob, mediaType: 'image/jpeg' };
}

/** One result per table found in the file (always one here). */
export async function readFile(call: ReadCall): Promise<ClaudeResult[]> {
  const { key, model } = claudeSettings();
  const declared = CLAUDE_TYPES[call.file.name.split('.').pop()?.toLowerCase() ?? '']!;
  const { blob, mediaType } = declared === 'application/pdf' ? { blob: call.file as Blob, mediaType: declared } : await prepareImage(call.file, declared);
  return [await readWithClaude({
    key, model, signal: call.signal, onProgress: call.onProgress,
    file: { name: call.file.name, mediaType, base64: await base64Of(blob), company: call.company },
  })];
}

export async function matchLines(call: { lines: LineForClaude[]; payments: PaymentForClaude[]; signal: AbortSignal }): Promise<MatchResult & { inputTokens: number; outputTokens: number }> {
  return matchWithClaude({ ...claudeSettings(), ...call });
}
