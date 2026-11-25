/** The shortest passphrase NoteFlare accepts, when one is set, recovered or changed. */
export const MIN_PASSPHRASE = 10

/**
 * Why a new passphrase, typed twice, can't be used yet: too short, or the two don't match (a typo
 * there would lock you out). Null when it can be used.
 */
export function newPassphraseProblem(pass: string, repeat: string): 'tooShort' | 'mismatch' | null {
  if (pass.length < MIN_PASSPHRASE) return 'tooShort'
  if (pass !== repeat) return 'mismatch'
  return null
}

/**
 * What to say under the field where a new passphrase is typed again, while it's typed: nothing yet
 * (empty, or so far a correct start of the first), that the two match, or that they don't. Once the
 * field is left (`left`), a correct start that stops short counts as not matching.
 */
export function repeatState(pass: string, repeat: string, left = false): 'match' | 'mismatch' | null {
  if (!repeat) return null
  if (repeat === pass) return pass ? 'match' : null
  if (!left && pass.startsWith(repeat)) return null
  return 'mismatch'
}
