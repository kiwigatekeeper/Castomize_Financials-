/**
 * What claude.ai offers a page it shows: asking Claude on the viewer's own
 * plan, a private store in their account, and saving a file. Only the parts
 * used here are described. Checked against runtime contract 0.2.114 (December 2026).
 */

export interface SampleError { code: string; message: string; text?: string; reason?: string }
export interface SampleOptions {
  onText?: (u: { text: string; delta: string }) => void;
  signal?: AbortSignal;
  images?: Blob[];
  modelTier?: 'quick' | 'default' | 'complex';
  cache?: boolean | { gcTime?: number; refresh?: boolean };
}
export interface Sample {
  (input: string, options?: SampleOptions): Promise<{ text: string; truncated: boolean }>;
  limits(): Promise<{ maxPromptBytes: number; images?: { maxCount: number; maxInputBytes: number; mediaTypes: string[] } }>;
}

export interface Snapshot { exists: boolean; data(): Record<string, unknown> | undefined; metadata: { fromCache: boolean; hasPendingWrites: boolean } }
export interface DocRef {
  get(): Promise<Snapshot>;
  set(data: Record<string, unknown>): Promise<void>;
  delete(): Promise<void>;
  onSnapshot(next: (s: Snapshot) => void, error?: (e: { code: string; message: string }) => void): () => void;
}
export interface Store { doc(path: string): DocRef }
export interface User { id(): Promise<string | null> }
export interface Downloads { save(r: { filename: string; data: string | Blob }): Promise<{ status: string }> }

interface Hot { data?: unknown; ready?: (start: (data: unknown) => void) => void; snapshot?: (make: () => unknown) => void }
interface Bridge { use(name: string): Promise<unknown>; hot?: Hot }

const bridge = (): Bridge | undefined => (globalThis as { claude?: Bridge }).claude;

/** Null when this view cannot do it: not signed in, or opened outside Claude. */
export async function use(name: 'sample'): Promise<Sample | null>;
export async function use(name: 'db'): Promise<Store | null>;
export async function use(name: 'user'): Promise<User | null>;
export async function use(name: 'downloads'): Promise<Downloads | null>;
export async function use(name: string): Promise<unknown> {
  try { return (await bridge()?.use(name)) ?? null; } catch { return null; }
}

export const hot = (): Hot | undefined => bridge()?.hot;
