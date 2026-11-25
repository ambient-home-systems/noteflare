/**
 * The entry of dist/share/markdown.js (built on its own, see vite.config.ts), loaded by the shared
 * note's page (worker/shares.ts). It only defines the renderer; the page calls it once the note
 * is decrypted, and shows plain text if this file didn't load.
 */
import { renderMarkdown, type ShareLabels } from './renderMarkdown'

declare global {
  interface Window {
    noteflareMarkdown?: (source: string, labels?: ShareLabels) => Node
  }
}

window.noteflareMarkdown = (source, labels) => renderMarkdown(source, document as never, labels) as unknown as Node
