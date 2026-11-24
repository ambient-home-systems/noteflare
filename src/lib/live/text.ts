/**
 * Text helpers for live editing: turning a textarea's new value into the smallest change to a
 * shared text, keeping your cursor in place when others' changes arrive, and a fingerprint of a
 * note's text to tell the live document's own saves from edits made elsewhere.
 */
import type * as Y from 'yjs'

/** Make `text` read `next` with one replace: the part between what they have in common at each end. */
export function applyTextChange(text: Y.Text, next: string) {
  const prev = text.toString()
  if (prev === next) return
  let start = 0
  const max = Math.min(prev.length, next.length)
  while (start < max && prev.charCodeAt(start) === next.charCodeAt(start)) start++
  let end = 0
  while (end < max - start && prev.charCodeAt(prev.length - 1 - end) === next.charCodeAt(next.length - 1 - end)) end++
  // Don't split a surrogate pair (an emoji) at either edge.
  if (start > 0 && isHigh(prev.charCodeAt(start - 1))) start--
  if (end > 0 && isLow(prev.charCodeAt(prev.length - end))) end--
  const removed = prev.length - start - end
  const inserted = next.slice(start, next.length - end)
  if (removed > 0) text.delete(start, removed)
  if (inserted) text.insert(start, inserted)
}
const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff
const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff

/** One step of a Yjs text change: keep, insert or delete. */
export type TextDelta = { retain?: number; insert?: string | object; delete?: number }[]

/**
 * Where an index (a cursor) ends up after a change made elsewhere. Text inserted exactly at the
 * cursor goes after it, as people expect when someone else types where they are.
 */
export function shiftIndex(index: number, delta: TextDelta): number {
  let old = 0
  let out = index
  for (const op of delta) {
    if (op.retain) old += op.retain
    else if (op.insert !== undefined) {
      const n = typeof op.insert === 'string' ? op.insert.length : 1
      if (old < index) out += n
    } else if (op.delete) {
      if (old < index) out -= Math.min(op.delete, index - old)
      old += op.delete
    }
  }
  return Math.max(0, out)
}

/** A short fingerprint of a note's title and body (FNV-1a, 2 × 32 bits). Not a secret: it's inside the encrypted note. */
export function textHash(title: string, body: string): string {
  const s = `${title}\u0000${body}`
  let a = 0x811c9dc5
  let b = 0x01000193 ^ s.length
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    a = Math.imul(a ^ c, 0x01000193)
    b = Math.imul(b ^ c, 0x5bd1e995) ^ (b >>> 13)
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0')
}
