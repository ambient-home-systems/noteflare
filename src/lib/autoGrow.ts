/**
 * Textareas that grow with their text (M-06). The app sizes them with CSS `field-sizing: content`,
 * which Safari has only from 26.2 (iOS 26.2) and Firefox from 152. Without it a textarea stays
 * the height of its `min-height` and scrolls inside whatever scrolls around it, so there it is
 * grown by script instead: height set to fit its content, after every change.
 */

type Supports = { supports?: (property: string, value: string) => boolean }

/** Whether the browser sizes `field-sizing: content` textareas itself. */
export function supportsFieldSizing(css: Supports | undefined = typeof CSS === 'undefined' ? undefined : CSS): boolean {
  // No CSS object at all (tests, very old browsers): nothing to do without a layout either.
  if (!css?.supports) return true
  return css.supports('field-sizing', 'content')
}

/** The parts of a textarea that fitting it reads and writes. */
export type Growable = {
  style: { height: string }
  scrollHeight: number
  offsetHeight: number
  clientHeight: number
}

/**
 * Set a textarea's height to fit its text. Its CSS min-height still applies (the height is set
 * inline, and min-height wins over height). The borders count, since scrollHeight leaves them out.
 */
export function fitToContent(el: Growable) {
  el.style.height = 'auto'
  const borders = el.offsetHeight - el.clientHeight
  el.style.height = `${el.scrollHeight + borders}px`
}
