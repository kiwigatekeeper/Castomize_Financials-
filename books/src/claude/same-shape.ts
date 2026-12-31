/** Checked by the compiler only: every "*.claude.ts" file offers what the file it replaces does. */
type Fits<Site, Claude extends Site> = Claude;
export type Checks = [
  Fits<typeof import('../store/db'), typeof import('../store/db.claude')>,
  Fits<typeof import('../store/claude-settings'), typeof import('../store/claude-settings.claude')>,
  Fits<typeof import('../import/reading'), typeof import('../import/reading.claude')>,
  Fits<typeof import('../ui/claude-key'), typeof import('../ui/claude-key.claude')>,
  Fits<typeof import('../ui/host'), typeof import('../ui/host.claude')>,
  Fits<typeof import('../ui/words'), typeof import('../ui/words.claude')>,
  Fits<typeof import('../ui/importing-parts'), typeof import('../ui/importing-parts.claude')>,
];
