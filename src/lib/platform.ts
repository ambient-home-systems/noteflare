/** A Mac (or an iPhone or iPad with a keyboard): ⌘ where others have Ctrl. */
export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

/**
 * WebKit: every browser on iPhone and iPad, and Safari on a Mac (iPadOS asks for desktop pages as a
 * Mac; a touch screen gives it away). Chromium and Firefox are not, though they say AppleWebKit.
 */
export function isWebKit(ua = typeof navigator === 'undefined' ? '' : navigator.userAgent): boolean {
  if (/iPhone|iPad|iPod/.test(ua)) return true
  if (/Macintosh/.test(ua) && typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1) return true
  return /AppleWebKit/.test(ua) && !/(?:Chrome|Chromium|CriOS|Edg|OPR|Firefox|FxiOS)\//.test(ua)
}
