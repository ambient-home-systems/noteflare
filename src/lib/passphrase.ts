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
