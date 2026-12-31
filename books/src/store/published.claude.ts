import type { Published } from './published';
import type { Backup } from './state';

/** Takes the place of published.ts: inside Claude, the figures are the person's own, saved in their account. */
export class CannotLoad extends Error {}
export const findPublished = async (): Promise<Published | null> => null;
export async function openWithLink(): Promise<Backup> { throw new Error('Not used here.'); }
export const openRemembered = async (): Promise<Backup | null> => null;
export const linkInUse = (): string | null => null;
export async function forgetDevice(): Promise<void> { /* nothing is kept */ }
export { WrongLink } from './lock';
