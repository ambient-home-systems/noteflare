import { dateLocale } from '@/i18n'

/** "3 minutes ago", "in 2 days" — in the current UI language. */
export function relativeTime(ms: number) {
  const diff = (ms - Date.now()) / 1000
  const rtf = new Intl.RelativeTimeFormat(dateLocale(), { numeric: 'auto' })
  const steps: [Intl.RelativeTimeFormatUnit, number][] = [
    ['year', 31536000],
    ['month', 2592000],
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60],
  ]
  for (const [unit, sec] of steps) if (Math.abs(diff) >= sec) return rtf.format(Math.round(diff / sec), unit)
  return rtf.format(0, 'minute')
}

/** A timestamp, or a calendar date like "2026-11-17" (shown as that day everywhere). */
export function shortDate(input: number | string) {
  const dateOnly = typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input)
  return new Date(input).toLocaleDateString(dateLocale(), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    ...(dateOnly ? { timeZone: 'UTC' } : null),
  })
}

/**
 * When a row in the list view was last edited, as short as it can be told apart: the time for today
 * ("14:32"), the day and month for this year ("Dec 2"), with the year before that ("Dec 2, 2025").
 * `now` is passed in, so the boundary at midnight can be tested.
 */
export function listDate(ms: number, now: number = Date.now(), locale: string = dateLocale()): string {
  const d = new Date(ms)
  const n = new Date(now)
  if (d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate())
    return d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  if (d.getFullYear() === n.getFullYear()) return d.toLocaleDateString(locale, { day: 'numeric', month: 'short' })
  return d.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' })
}

/** The whole date and time, for a tooltip on a short one. */
export function fullDateTime(ms: number, locale: string = dateLocale()): string {
  return new Date(ms).toLocaleString(locale, { dateStyle: 'full', timeStyle: 'short' })
}
