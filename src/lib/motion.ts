import { flushSync } from 'react-dom'

/**
 * Animations on this device (Settings → General): follow the system's reduced-motion setting,
 * always on, or off. "Off" is also the kill switch for a browser that misbehaves with View Transitions.
 */
export type Animations = 'system' | 'on' | 'off'
export const ANIMATIONS_KEY = 'noteflare:animations'

export function readAnimations(): Animations {
  try {
    const v = localStorage.getItem(ANIMATIONS_KEY)
    return v === 'on' || v === 'off' ? v : 'system'
  } catch {
    return 'system'
  }
}

/** Save the choice and mark the page, so CSS animations follow it too (html.reduce-motion / html.force-motion). */
export function saveAnimations(value: Animations) {
  try {
    if (value === 'system') localStorage.removeItem(ANIMATIONS_KEY)
    else localStorage.setItem(ANIMATIONS_KEY, value)
  } catch {
    /* per-device preference only */
  }
  applyAnimationsClass(value)
  return value
}

export function applyAnimationsClass(value: Animations = readAnimations()) {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.classList.toggle('reduce-motion', value === 'off')
  root.classList.toggle('force-motion', value === 'on')
}

export function prefersReducedMotion() {
  const choice = readAnimations()
  if (choice === 'off') return true
  if (choice === 'on') return false
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * View Transitions are used only where `view-transition-class` is supported too:
 * classes are what lets us layer groups (editor above backdrop above cards).
 */
export const supportsViewTransitions = () =>
  typeof document !== 'undefined' &&
  'startViewTransition' in document &&
  typeof CSS !== 'undefined' &&
  CSS.supports('view-transition-class', 'card') &&
  !prefersReducedMotion()

/**
 * Which note cards take part in a transition: those on or near the screen,
 * one note's card, or none. Every named element costs the browser a snapshot,
 * so a board of hundreds of notes must never name them all.
 */
export type TransitionCards = 'near' | 'none' | { id: string }

/** The most cards that get a `view-transition-name` at once. More made Chromium's tab crash. */
export const MAX_NAMED_CARDS = 12

const CARD_MARK = 'data-vt'

/**
 * Of the cards' boxes (top and bottom, in viewport pixels), the indexes of those to name:
 * on screen first, then the nearest ones within half a screen, at most `max`.
 */
export function chooseNear(boxes: { top: number; bottom: number }[], viewport: number, max = MAX_NAMED_CARDS): number[] {
  const margin = viewport / 2
  const distance = (b: { top: number; bottom: number }) => (b.bottom < 0 ? -b.bottom : b.top > viewport ? b.top - viewport : 0)
  return boxes
    .map((b, i) => ({ i, d: distance(b), b }))
    .filter(({ b }) => b.bottom > -margin && b.top < viewport + margin)
    .sort((x, y) => x.d - y.d || x.i - y.i)
    .slice(0, max)
    .map(({ i }) => i)
}

function pickCards(cards: TransitionCards): HTMLElement[] {
  if (cards === 'none') return []
  const all = Array.from(document.querySelectorAll<HTMLElement>('[data-note]'))
  if (cards !== 'near') return all.filter((el) => el.dataset.note === cards.id).slice(0, 1)
  return chooseNear(
    all.map((el) => el.getBoundingClientRect()),
    innerHeight,
  ).map((i) => all[i])
}

/** The transition running now, if any: a second one never starts on top of it. */
let running: ViewTransition | null = null

/** Start a View Transition safely: if the browser throws, the update runs straight away instead. */
function startSafely(update: () => void): ViewTransition | null {
  try {
    const t = document.startViewTransition(update)
    running = t
    const clear = () => {
      if (running === t) running = null
    }
    t.finished.then(clear, clear)
    return t
  } catch {
    running = null
    update()
    return null
  }
}

/**
 * Run a state update inside a View Transition so elements with a
 * `view-transition-name` slide/morph to their new place. Cards get their name
 * (index.css) only while marked here: before the update for where they are,
 * after it for the ones that arrive.
 * Unsupported browser, reduced motion, animations off, or another transition still running: just update.
 */
export function transition(update: () => void, cards: TransitionCards = 'near') {
  if (!supportsViewTransitions() || running) return update()
  const before = pickCards(cards)
  for (const el of document.querySelectorAll(`[${CARD_MARK}]`)) el.removeAttribute(CARD_MARK)
  for (const el of before) el.setAttribute(CARD_MARK, '')
  const t = startSafely(() => {
    flushSync(update)
    // Cards that arrive are named too, but never more than the cap in all.
    let named = document.querySelectorAll(`[${CARD_MARK}]`).length
    for (const el of pickCards(cards)) {
      if (el.hasAttribute(CARD_MARK)) continue
      if (named >= MAX_NAMED_CARDS) break
      el.setAttribute(CARD_MARK, '')
      named++
    }
  })
  if (!t) return
  // An interrupted transition is expected, not an error.
  const ignore = () => {}
  t.ready.catch(ignore)
  t.finished.catch(ignore)
  t.updateCallbackDone.catch(ignore)
  t.finished.finally(() => {
    for (const el of document.querySelectorAll(`[${CARD_MARK}]`)) el.removeAttribute(CARD_MARK)
  }).catch(ignore)
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** A string that looks like ciphertext — decoration only. */
export function cipherNoise(length: number) {
  const bytes = crypto.getRandomValues(new Uint8Array(length))
  return Array.from(bytes, (b) => B64[b & 63]).join('')
}

export const vtName = (id: string) => `note-${id}`

/** Characters of ciphertext a card shows while it's revealed: enough to fill a card's top, no more. */
export const REVEAL_NOISE = 240

/**
 * A phone or laptop with little memory or few cores: the unlock reveal is skipped there. Chromium's
 * tab could crash animating many layers at once right after unlocking (STAB-01).
 */
export function lowEndDevice(nav: { deviceMemory?: number; hardwareConcurrency?: number } | null = typeof navigator !== 'undefined' ? (navigator as { deviceMemory?: number; hardwareConcurrency?: number }) : null): boolean {
  if (!nav) return false
  if (typeof nav.deviceMemory === 'number' && nav.deviceMemory < 4) return true
  return typeof nav.hardwareConcurrency === 'number' && nav.hardwareConcurrency > 0 && nav.hardwareConcurrency <= 4
}

/**
 * Layering inside a view transition. Every named element becomes its own group,
 * and groups paint in DOM order — not by the page's z-index — so without these
 * classes later cards would paint over the editor while it grows.
 * Matching z-index rules live in index.css.
 */
export const VT_CLASS = { card: 'card', fab: 'fab', editor: 'editor' } as const

/**
 * Theme switch: the new theme spreads out in a circle from the button that was pressed.
 * Named elements are flattened into one snapshot for the duration, so the whole page
 * reveals together instead of cards cross-fading on their own.
 */
export function themeTransition(origin: HTMLElement | null, update: () => void) {
  const root = document.documentElement
  if (!('startViewTransition' in document) || prefersReducedMotion() || !origin || running) return update()
  const r = origin.getBoundingClientRect()
  const x = r.left + r.width / 2
  const y = r.top + r.height / 2
  const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))

  root.classList.add('theme-vt')
  const done = () => root.classList.remove('theme-vt')
  const t = startSafely(() => flushSync(update))
  if (!t) return done()
  t.finished.then(done, done)
  t.updateCallbackDone.catch(() => {})
  t.ready
    .then(() =>
      root.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        { duration: 520, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', pseudoElement: '::view-transition-new(root)' },
      ),
    )
    .catch(() => {})
}
