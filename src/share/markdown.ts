/**
 * The entry of dist/share/markdown.js (built on its own, see vite.config.ts), loaded by the shared
 * note's page (worker/shares.ts). It only defines the renderer; the page calls it once the note
 * is decrypted, and shows plain text if this file didn't load.
 */
import { renderMarkdown } from './renderMarkdown'

declare global {
  interface Window {
    noteflareMarkdown?: (source: string) => Node
  }
}

window.noteflareMarkdown = (source) => renderMarkdown(source, document as never) as unknown as Node
