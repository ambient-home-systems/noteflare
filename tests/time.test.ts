import { describe, expect, it } from 'vitest'
import { fullDateTime, listDate } from '../src/lib/time'

// Local times, so the tests hold in any time zone.
const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime()
const now = at(2026, 12, 2, 15, 0)

describe('listDate (the list view’s Edited column)', () => {
  it('shows the time for a note edited today', () => {
    expect(listDate(at(2026, 12, 2, 14, 32), now, 'en-GB')).toBe('14:32')
    expect(listDate(at(2026, 12, 2, 14, 32), now, 'en-US')).toBe('02:32 PM')
  })

  it('shows the day and month for a note edited earlier this year', () => {
    expect(listDate(at(2026, 3, 9), now, 'en-US')).toBe('Mar 9')
    expect(listDate(at(2026, 3, 9), now, 'de-DE')).toBe('9. März')
  })

  it('adds the year for a note edited before this year', () => {
    expect(listDate(at(2025, 12, 2), now, 'en-US')).toBe('Dec 2, 2025')
    expect(listDate(at(2019, 7, 14), now, 'fr-FR')).toBe('14 juil. 2019')
  })

  it('turns from the time to the date at midnight', () => {
    const midnight = at(2026, 12, 2, 0, 0)
    expect(listDate(midnight, now, 'en-GB')).toBe('00:00')
    expect(listDate(midnight - 60_000, now, 'en-US')).toBe('Dec 1')
    // Just after midnight, yesterday evening's note shows its date, not its time.
    expect(listDate(at(2026, 12, 1, 23, 59), at(2026, 12, 2, 0, 1), 'en-US')).toBe('Dec 1')
    // And on the 1st of January, the last day of the year before has its year.
    expect(listDate(at(2025, 12, 31, 23, 59), at(2026, 1, 1, 0, 1), 'en-US')).toBe('Dec 31, 2025')
  })

  it('gives the whole date and time for the tooltip', () => {
    expect(fullDateTime(at(2026, 12, 2, 14, 32), 'en-US')).toBe('Wednesday, December 2, 2026 at 2:32 PM')
  })
})
