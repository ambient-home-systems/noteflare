/**
 * Small facts about this deployment from /me, kept apart from the modules that use them so the lock
 * screen's code doesn't pull in theirs (PERF-01).
 */

/** The owner's ready-made iPhone Shortcut (IOS_SHORTCUT_URL), if there is one (BM-02). */
let shortcutUrl: string | null = null
export const setIosShortcutUrl = (url: string | undefined) => void (shortcutUrl = url ?? null)
export const iosShortcutUrl = () => shortcutUrl
