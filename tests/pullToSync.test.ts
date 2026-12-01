import { describe, expect, it } from 'vitest'
import { canStartPull, PULL_MAX, PULL_THRESHOLD, pullDistance, pullIntent, pullPhase } from '../src/lib/pullToSync'

describe('pull to sync (M-16)', () => {
  it('follows the finger at half speed, then slows, up to a limit', () => {
    expect(pullDistance(-20)).toBe(0)
    expect(pullDistance(40)).toBe(20)
    expect(pullDistance(PULL_THRESHOLD * 2)).toBe(PULL_THRESHOLD)
    expect(pullDistance(PULL_THRESHOLD * 2 + 30)).toBe(PULL_THRESHOLD + 5)
    expect(pullDistance(2000)).toBe(PULL_MAX)
  })
  it('says pull, then release once letting go would sync', () => {
    expect(pullPhase(0)).toBe('idle')
    expect(pullPhase(PULL_THRESHOLD - 1)).toBe('pull')
    expect(pullPhase(PULL_THRESHOLD)).toBe('release')
  })
  it('decides on the first move: down is a pull, sideways or up is not', () => {
    expect(pullIntent(0, 0)).toBe(null)
    expect(pullIntent(0, 1)).toBe('pull')
    expect(pullIntent(3, 3)).toBe('pull')
    expect(pullIntent(-6, 4)).toBe('other')
    expect(pullIntent(0, -2)).toBe('other')
  })
  it('starts only at the top, with one finger, nothing open and the keyboard down', () => {
    const ok = { enabled: true, scrollY: 0, touches: 1, overlay: false, keyboard: false }
    expect(canStartPull(ok)).toBe(true)
    expect(canStartPull({ ...ok, enabled: false })).toBe(false)
    expect(canStartPull({ ...ok, scrollY: 1 })).toBe(false)
    expect(canStartPull({ ...ok, touches: 2 })).toBe(false)
    expect(canStartPull({ ...ok, overlay: true })).toBe(false)
    expect(canStartPull({ ...ok, keyboard: true })).toBe(false)
  })
})
