import type { Backup } from './state';

/** Takes the place of published.ts: inside Claude, the figures are the person's own, saved in their account. */
export class CannotLoad extends Error {}
export const findPublished = async (): Promise<Backup | null> => null;
