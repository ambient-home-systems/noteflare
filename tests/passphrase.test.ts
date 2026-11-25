import { describe, expect, it } from 'vitest'
import { MIN_PASSPHRASE, newPassphraseProblem, repeatState } from '../src/lib/passphrase'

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

describe('repeatState', () => {
  const pass = 'correct horse battery'

  it('says nothing while the repeat is empty or a correct start of the passphrase', () => {
    expect(repeatState(pass, '')).toBeNull()
    expect(repeatState(pass, 'correct ho')).toBeNull()
    expect(repeatState('', '')).toBeNull()
  })

  it('says they differ as soon as a typed character is wrong', () => {
    expect(repeatState(pass, 'correct hp')).toBe('mismatch')
    expect(repeatState(pass, `${pass}!`)).toBe('mismatch')
    expect(repeatState('', 'x')).toBe('mismatch')
  })

  it('says a repeat that stops short differs once the field is left', () => {
    expect(repeatState(pass, 'correct ho', true)).toBe('mismatch')
  })

  it('says they match when they do, typing or not', () => {
    expect(repeatState(pass, pass)).toBe('match')
    expect(repeatState(pass, pass, true)).toBe('match')
  })
})
