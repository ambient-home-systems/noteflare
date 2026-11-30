/**
 * Print a note (docs/PLAN.md section 18), and with it Save as PDF from the browser's print dialog,
 * which keeps the text real and selectable.
 *
 * Printing the editor where it stands would cut pages: it's a dialog that scrolls inside itself. So
 * the note is drawn again, as it reads, into an element of its own at the end of the page
 * (`#nf-print`), with its pictures decrypted and loaded first; the print styles in index.css hide
 * everything else, and the element goes when printing ends.
 *
 * The page title is left as it is ("NoteFlare"), so a note's title never reaches the browser's
 * history; the PDF's suggested name is therefore not the note's.
 */
import { loadAssets, NOTE_CSS, noteHtml, type NoteAssets } from './exportNote'
import type { Note } from './noteModel'

export const PRINT_ROOT_ID = 'nf-print'

/** What printing touches, so a test can stand in for the browser. */
export interface PrintEnv {
  doc: Pick<Document, 'createElement' | 'getElementById' | 'body'>
  win: Pick<Window, 'print' | 'addEventListener' | 'removeEventListener' | 'setTimeout'>
}

/** Draw `html` into the print element, wait for its pictures, print, and take the element away again. */
export async function printHtml(html: string, env: PrintEnv = { doc: document, win: window }): Promise<void> {
  const { doc, win } = env
  doc.getElementById(PRINT_ROOT_ID)?.remove()
  const root = doc.createElement('div')
  root.id = PRINT_ROOT_ID
  root.setAttribute('aria-hidden', 'true')
  root.innerHTML = `<style>${NOTE_CSS}</style><article class="nf-note">${html}</article>`
  doc.body.append(root)
  // Every picture decoded before the dialog opens, or it prints as an empty box.
  await Promise.all(Array.from(root.querySelectorAll('img'), (img) => img.decode().catch(() => {})))
  let gone = false
  const done = () => {
    if (gone) return
    gone = true
    win.removeEventListener('afterprint', done)
    root.remove()
  }
  win.addEventListener('afterprint', done)
  win.print()
  // Browsers whose print() returns at once fire afterprint later; one that never does still cleans up.
  win.setTimeout(done, 60_000)
}

/** Print a note as it reads: title, text, checkboxes, highlighted code, formulas, diagrams and pictures. */
export async function printNote(note: Pick<Note, 'title' | 'body'>, dek: CryptoKey | null, words: NoteAssets['words'], env?: PrintEnv): Promise<{ missing: number; leftOut: number }> {
  const { assets, missing, leftOut } = await loadAssets(note, dek, { math: 'htmlAndMathml', words })
  await printHtml(noteHtml(note, assets), env)
  return { missing, leftOut: leftOut.length }
}
