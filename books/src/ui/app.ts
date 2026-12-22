import type { Journal } from '../domain/journal';
import { setNegativeStyle } from '../reporting/format';
import { addLog, loadJournals, loadState, saveState, type LogEntry, type SavedState } from '../store/db';

/** The app's in-memory copy of what is stored in this browser. */
export const app = {
  state: null as unknown as SavedState,
  journals: [] as Journal[],
  /** Unsaved edits on the Outlook, Monthly or Pipeline screens. */
  dirty: false,
  /** The Edit figures switch. Off when the app opens, so nothing changes by accident. */
  editing: false,
};

export async function boot(): Promise<void> {
  app.state = await loadState();
  app.journals = await loadJournals();
  setNegativeStyle(app.state.settings.negativeStyle);
}

export async function persist(log?: Omit<LogEntry, 'id' | 'at'>): Promise<void> {
  await saveState(app.state);
  if (log) await addLog(log);
  app.dirty = false;
}

export async function reloadJournals(): Promise<void> {
  app.journals = await loadJournals();
}

export function companyName(): string {
  return app.state.historical?.company ?? app.state.pack?.company ?? 'Your company';
}
