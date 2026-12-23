/** When to rebuild a coral after vault changes (pure; plant-view keeps the clock).
 *
 *  A rebuild is a full build plus update on Obsidian's one main thread: while
 *  it runs, nothing else in Obsidian moves, typing included (keys wait, they are
 *  not lost). On the founder's Main Vault with all files shown (27,854 items)
 *  that is about 1.8–2.0 s; a made-up 40,000-item vault takes 2.7 s. Agents
 *  writing new files one after another (what Pro is for) used to cost one
 *  rebuild per file whenever the files came more than 300 ms apart.
 *
 *  So the wait grows with the coral's own rebuild time:
 *  - quiet: rebuild only after a pause in changes of 2 × the last rebuild
 *    (300 ms at least — a small coral still updates at once — 4 s at most);
 *  - typing: not within 1.5 s of a key press, so a stall never lands mid-word;
 *  - but never later than `maxWait` after the first change waiting
 *    (8 s, or 5 × the last rebuild if longer), so a steady stream of files
 *    still shows, and the coral is busy rebuilding at most about a sixth of
 *    the time;
 *  - the founder's own action in the coral (a lief he just grew, waiting to be
 *    selected) rebuilds after the old 300 ms, whatever else is going on. */

export const MIN_QUIET_MS = 300;
export const MAX_QUIET_MS = 4000;
export const TYPING_HOLD_MS = 1500;
export const MIN_MAX_WAIT_MS = 8000;

export interface PacingState {
  /** When the oldest change still waiting arrived. */
  firstChangeAt: number;
  /** When the latest change arrived. */
  lastChangeAt: number;
  /** The last key press anywhere in Obsidian (-Infinity: none yet). */
  lastKeyAt: number;
  /** How long the last rebuild of this coral took (0: none measured yet). */
  lastRebuildMs: number;
  /** The change is the founder's own action in the coral: rebuild promptly. */
  ownAction: boolean;
}

/** The time at which to rebuild. */
export function rebuildAt(s: PacingState): number {
  if (s.ownAction) return s.lastChangeAt + MIN_QUIET_MS;
  const quiet = Math.min(MAX_QUIET_MS, Math.max(MIN_QUIET_MS, 2 * s.lastRebuildMs));
  const maxWait = Math.max(MIN_MAX_WAIT_MS, 5 * s.lastRebuildMs);
  const due = Math.max(s.lastChangeAt + quiet, s.lastKeyAt + TYPING_HOLD_MS);
  return Math.min(due, s.firstChangeAt + maxWait);
}

/** The last key press anywhere in Obsidian (main.ts listens on every window). */
let lastKeyAt = Number.NEGATIVE_INFINITY;
export function noteKeyPress(at: number): void { lastKeyAt = at; }
export function lastKeyPressAt(): number { return lastKeyAt; }
