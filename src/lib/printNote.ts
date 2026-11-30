/**
 * Print a note (docs/PLAN.md section 18), and with it Save as PDF from the browser's print dialog,
 * which keeps the text real and selectable.
 *
 * Printing the editor where it stands would cut pages: it's a dialog that scrolls inside itself. So
 * the note is drawn again, as it reads, into an element of its own at the end of the page
 * (`#nf-print`, hidden on screen), with its pictures decrypted and decoded first; the print styles
 * in index.css hide everything else, and the element goes when printing ends.
 *
 * WebKit (Safari, and every browser on iPhone and iPad) ignores `print()` unless it's called during
 * the tap or key press that asked for it, and drawing the note takes a moment (pictures are
 * decrypted, formulas and diagrams loaded). So printing is in two halves: `preparePrint` draws the
 * note ahead (the editor starts it when Print and export opens), and `printPrepared` only calls
 * `print()`, synchronously, from the tap. Where print() may come later, `printNote` does both.
 *
 * The page title is left as it is, so a note's title never reaches the browser's history; the PDF's
 * suggested name is therefore not the note's.
 */
import { loadAssets, NOTE_CSS, noteHtml, type NoteAssets } from './exportNote'
import type { Note } from './noteModel'

export const PRINT_ROOT_ID = 'nf-print'

/** What printing touches, so a test can stand in for the browser. */
export interface PrintEnv {
  doc: Pick<Document, 'createElement' | 'getElementById' | 'body'>
  win: Pick<Window, 'print' | 'addEventListener' | 'removeEventListener' | 'setTimeout'>
}
const browser = (): PrintEnv => ({ doc: document, win: window })

/**
 * True where print() must be called during the user's tap or key press: WebKit, which is every
 * browser on iPhone and iPad and Safari on a Mac. Chromium and Firefox print after an await too.
 */
export function printNeedsGesture(ua = typeof navigator === 'undefined' ? '' : navigator.userAgent): boolean {
  if (/iPhone|iPad|iPod/.test(ua)) return true
  // iPadOS asks for desktop pages as a Mac; a touch screen gives it away.
  if (/Macintosh/.test(ua) && typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1) return true
  return /AppleWebKit/.test(ua) && !/(?:Chrome|Chromium|CriOS|Edg|OPR|Firefox|FxiOS)\//.test(ua)
}

/**
 * True in a web app added to the Home Screen on iPhone or iPad: there iOS offers no printing at all
 * (print() does nothing), so the editor says so and offers the note as a web page to share instead.
 */
export function printUnavailable(ua = typeof navigator === 'undefined' ? '' : navigator.userAgent): boolean {
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1)
  if (!ios || typeof window === 'undefined') return false
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true || window.matchMedia?.('(display-mode: standalone)').matches
  return !!standalone
}

/** A note drawn and ready to print: its element on the page (hidden on screen), and what it was made from. */
export interface PreparedPrint {
  /** The title and text it shows: a later edit makes it stale. */
  key: string
  root: HTMLElement
  missing: number
  leftOut: number
}

let prepared: PreparedPrint | null = null
let preparing: { key: string; promise: Promise<PreparedPrint> } | null = null
const keyOf = (note: Pick<Note, 'title' | 'body'>) => `${note.title}\n${note.body}`

/** Draw `html` into the print element and decode its pictures. Replaces any element already there. */
export async function mountPrint(html: string, env: PrintEnv = browser()): Promise<HTMLElement> {
  const { doc } = env
  doc.getElementById(PRINT_ROOT_ID)?.remove()
  const root = doc.createElement('div')
  root.id = PRINT_ROOT_ID
  root.setAttribute('aria-hidden', 'true')
  root.innerHTML = `<style>${NOTE_CSS}</style><article class="nf-note">${html}</article>`
  doc.body.append(root)
  // Every picture decoded before the dialog opens, or it prints as an empty box.
  await Promise.all(Array.from(root.querySelectorAll('img'), (img) => img.decode().catch(() => {})))
  return root
}

/** Print what's in `root` now (synchronously: call it from the tap), and take it away when printing ends. */
export function firePrint(root: HTMLElement, env: PrintEnv = browser()): void {
  const { win } = env
  let gone = false
  const done = () => {
    if (gone) return
    gone = true
    win.removeEventListener('afterprint', done)
    root.remove()
    if (prepared?.root === root) prepared = null
  }
  win.addEventListener('afterprint', done)
  win.print()
  // Browsers whose print() returns at once fire afterprint later; one that never does still cleans up.
  win.setTimeout(done, 60_000)
}

/** Draw `html`, wait for its pictures, then print. For browsers that allow print() after an await. */
export async function printHtml(html: string, env: PrintEnv = browser()): Promise<void> {
  firePrint(await mountPrint(html, env), env)
}

/**
 * Draw a note for printing ahead of the tap that prints it. Drawing the same title and text again
 * reuses what's there; a different note (or an edit) replaces it.
 */
export function preparePrint(note: Pick<Note, 'title' | 'body'>, dek: CryptoKey | null, words: NoteAssets['words'], env: PrintEnv = browser()): Promise<PreparedPrint> {
  const key = keyOf(note)
  if (prepared?.key === key && prepared.root.isConnected) return Promise.resolve(prepared)
  if (preparing?.key === key) return preparing.promise
  const promise = (async () => {
    const { assets, missing, leftOut } = await loadAssets(note, dek, { math: 'htmlAndMathml', words })
    const root = await mountPrint(noteHtml(note, assets), env)
    // Only the newest preparation stands: an older one that finished late goes.
    if (preparing?.key !== key) {
      root.remove()
      throw new Error('superseded')
    }
    prepared = { key, root, missing, leftOut: leftOut.length }
    preparing = null
    return prepared
  })()
  preparing = { key, promise }
  promise.catch(() => {
    if (preparing?.promise === promise) preparing = null
  })
  return promise
}

/** Print the note drawn by preparePrint, if it's ready and still shows this title and text. False when it isn't. */
export function printPrepared(note: Pick<Note, 'title' | 'body'>, env: PrintEnv = browser()): PreparedPrint | null {
  const ready = prepared
  if (!ready || ready.key !== keyOf(note) || !ready.root.isConnected) return null
  firePrint(ready.root, env)
  return ready
}

/** Forget a prepared note and take its element off the page (the editor closed, the note changed, NoteFlare locked). */
export function discardPrint(): void {
  prepared?.root.remove()
  prepared = null
  preparing = null
}

/** Print a note as it reads: title, text, checkboxes, highlighted code, formulas, diagrams and pictures. */
export async function printNote(note: Pick<Note, 'title' | 'body'>, dek: CryptoKey | null, words: NoteAssets['words'], env: PrintEnv = browser()): Promise<{ missing: number; leftOut: number }> {
  const ready = await preparePrint(note, dek, words, env)
  firePrint(ready.root, env)
  return { missing: ready.missing, leftOut: ready.leftOut }
}
