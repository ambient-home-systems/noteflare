import { describe, expect, it } from 'vitest'
import { MIN_PASSPHRASE, newPassphraseProblem } from '../src/lib/passphrase'

describe('newPassphraseProblem', () => {
  const good = 'correct horse battery'

  it('accepts a long enough passphrase typed the same twice', () => {
    expect(newPassphraseProblem(good, good)).toBeNull()
    expect(newPassphraseProblem('x'.repeat(MIN_PASSPHRASE), 'x'.repeat(MIN_PASSPHRASE))).toBeNull()
  })

  it('catches a typo in the repeat, so a recovery or setup never saves one', () => {
    expect(newPassphraseProblem(good, 'correct horse batery')).toBe('mismatch')
    expect(newPassphraseProblem(good, '')).toBe('mismatch')
    expect(newPassphraseProblem(good, `${good} `)).toBe('mismatch')
  })

  it('says too short before mismatch', () => {
    expect(newPassphraseProblem('short', 'other')).toBe('tooShort')
    expect(newPassphraseProblem('x'.repeat(MIN_PASSPHRASE - 1), 'x'.repeat(MIN_PASSPHRASE - 1))).toBe('tooShort')
  })
})
