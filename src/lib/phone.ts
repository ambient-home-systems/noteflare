/**
 * The phone layout, for scripts (M-02). The same queries are the `phone:` and `desk:` variants in
 * src/index.css; tests/phone.test.ts keeps them equal.
 *
 * A phone is a narrow screen, or a touch screen too short for the desktop layout: a phone on its
 * side (852×393) gets the full-screen editor and dialogs centred above the keyboard, as it does
 * upright. Touch screens 1024px and wider stay desktop, so a tablet doesn't change layout when its
 * keyboard shortens the window.
 */
export const PHONE_NARROW = '(width < 640px)'
export const PHONE_SHORT = '(pointer: coarse) and (height < 500px) and (width < 1024px)'
export const PHONE_QUERY = `${PHONE_NARROW}, ${PHONE_SHORT}`

/** Whether the phone layout applies now. */
export const isPhone = () => typeof matchMedia === 'function' && matchMedia(PHONE_QUERY).matches

/**
 * No mouse or trackpad at all: a phone, or a tablet without one. The `touch-only:` variant in
 * src/index.css is the same query (tests/phone.test.ts). Things a pointer reaches by hovering
 * (a strike-through that says "click removes this") need a visible control here instead (M-04).
 */
export const TOUCH_ONLY_QUERY = 'not all and (any-pointer: fine)'

/**
 * The bottom tab bar (M-09): a phone held upright. Not a phone on its side, which has too little height
 * to give 57 px of it to a bar; there the drawer is the way around, as before.
 */
export const TABBAR_QUERY = `${PHONE_NARROW} and (orientation: portrait)`
