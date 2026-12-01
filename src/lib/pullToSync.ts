/**
 * Pull down on the board to sync (M-16): an installed iPhone app has no reload button, and Sync now is
 * two taps deep in the account menu. The gesture's arithmetic lives here; src/hooks/usePullToSync.ts
 * follows the finger.
 */

/** How far (in CSS px, after resistance) the indicator must come down before letting go syncs. */
export const PULL_THRESHOLD = 64
/** The furthest the indicator comes down. */
export const PULL_MAX = 96

/** The finger's travel, with resistance: the indicator follows at half speed and slows near PULL_MAX. */
export function pullDistance(dy: number): number {
  if (dy <= 0) return 0
  const d = dy / 2
  return d <= PULL_THRESHOLD ? d : Math.min(PULL_MAX, PULL_THRESHOLD + (d - PULL_THRESHOLD) / 3)
}

export type PullPhase = 'idle' | 'pull' | 'release' | 'syncing'

export const pullPhase = (distance: number): PullPhase => (distance <= 0 ? 'idle' : distance >= PULL_THRESHOLD ? 'release' : 'pull')

/**
 * After the finger's first move, `dx`, `dy` from where it touched: 'pull' when it's going down at least as
 * much as sideways, 'other' for a scroll up or a sideways swipe (a row of chips), null before it moves.
 * Decided on the first move, not after a few pixels: Safari commits to its own scrolling (and, at the
 * top, its pull to reload) on the first touchmove that isn't cancelled.
 */
export function pullIntent(dx: number, dy: number): 'pull' | 'other' | null {
  if (dx === 0 && dy === 0) return null
  return dy > 0 && dy >= Math.abs(dx) ? 'pull' : 'other'
}

/**
 * Whether a pull may start now: a touch on the board scrolled to its top, nothing selected, and no
 * editor, dialog, drawer or menu open (`overlay`), the keyboard down.
 */
export function canStartPull(s: { enabled: boolean; scrollY: number; touches: number; overlay: boolean; keyboard: boolean }): boolean {
  return s.enabled && s.touches === 1 && s.scrollY <= 0 && !s.overlay && !s.keyboard
}
