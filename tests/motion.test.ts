import { describe, expect, it } from 'vitest'
import { chooseNear, lowEndDevice, MAX_NAMED_CARDS, REVEAL_NOISE } from '../src/lib/motion'

const box = (top: number, height = 200) => ({ top, bottom: top + height })

describe('chooseNear (which cards get a view-transition-name)', () => {
  it('never names more than 12 cards, however many are near the screen', () => {
    // A dense board: 600 small cards, many of them on or near an 900px screen.
    const boxes = Array.from({ length: 600 }, (_, i) => box(Math.floor(i / 6) * 40 - 400, 36))
    const picked = chooseNear(boxes, 900)
    expect(MAX_NAMED_CARDS).toBe(12)
    expect(picked.length).toBe(12)
  })

  it('prefers the cards on screen over those just off it', () => {
    const boxes = [box(-300), box(1000), box(100), box(500)]
    expect(chooseNear(boxes, 900, 2)).toEqual([2, 3])
  })

  it('leaves out cards more than half a screen away', () => {
    const boxes = [box(-1000), box(2000), box(0)]
    expect(chooseNear(boxes, 900)).toEqual([2])
  })
})

describe('the unlock reveal (STAB-01)', () => {
  it('is skipped on devices with little memory or few cores', () => {
    expect(lowEndDevice({ deviceMemory: 2, hardwareConcurrency: 8 })).toBe(true)
    expect(lowEndDevice({ deviceMemory: 8, hardwareConcurrency: 4 })).toBe(true)
    expect(lowEndDevice({ deviceMemory: 8, hardwareConcurrency: 8 })).toBe(false)
    // Safari and Firefox don't say how much memory there is.
    expect(lowEndDevice({ hardwareConcurrency: 10 })).toBe(false)
    expect(lowEndDevice(null)).toBe(false)
  })

  it('shows a short line of noise per card, not a page of it', () => {
    expect(REVEAL_NOISE).toBeLessThanOrEqual(240)
  })
})
