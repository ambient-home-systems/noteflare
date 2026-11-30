/** A Mac (or an iPhone or iPad with a keyboard): ⌘ where others have Ctrl. */
export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
