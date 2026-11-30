/**
 * One note out of NoteFlare (docs/PLAN.md section 18): as a web page, as HTML for printing or the
 * clipboard, and as Markdown (a .md file, or a .zip with its pictures and files). Everything is made
 * in the browser from what's already decrypted; the server is asked for nothing but the encrypted
 * attachments, as when the note is shown.
 *
 * `noteHtml` is pure (no DOM, no network), so what a page can load is decided here and tested:
 * pictures are `data:` addresses or left out, formulas are drawn (MathML in a downloaded page, which
 * needs no styles or fonts), diagrams are pictures, files are named, never linked.
 */
import { parseMarkdown } from '@tanstack/markdown/parser'
import { renderHtml } from '@tanstack/markdown/html'
import type { BlockNode, CodeHighlighter, InlineNode, MarkdownDocument, MarkdownExtension } from '@tanstack/markdown'
import { DIAGRAM_TAG, MARKDOWN_EXTENSIONS, MATH_BLOCK_TAG, MATH_TAG } from './math'
import { attachmentMotion, attachmentRef, attachmentRefs, attachmentSize, attachmentThumbId, attachmentExportName, loadAttachment, loadImage, loadMedia } from './attachments'
import { HERE, parseNoteHref } from './noteLinks'
import { storedSize } from './files'
import { firstLine, markdownEntries, safeName, toMarkdownFile } from './exportNotes'
import { makeZip, type ZipEntry } from './zip'
import type { Note } from './noteModel'

/** Pictures (and files in a .zip) over this size are left out of a single-note export and listed. */
export const EXPORT_MAX_PICTURE = 20 * 1024 * 1024

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

export interface Picture {
  url: string
  width?: number
  height?: number
}

/** What the HTML can draw. Anything absent is shown as written (a formula, a diagram's source) or named (a picture). */
export interface NoteAssets {
  /** The picture for an attachment's image link, as a `data:` (or `blob:`) address; null: left out. */
  picture?: (src: string) => Picture | null
  /** A formula's HTML; null when it can't be drawn. */
  math?: (tex: string, display: boolean) => string | null
  /** A diagram as a picture; null when it can't be drawn. */
  diagram?: (source: string) => Picture | null
  highlighter?: CodeHighlighter
  /** Words: what a picture left out, or a diagram, is called. */
  words: { picture: string; diagram: string }
}

/** The note as the renderer parses it in the app: formulas, diagrams, no front matter. */
const parse = (body: string): MarkdownDocument => parseMarkdown(body, { frontmatter: false, extensions: MARKDOWN_EXTENSIONS })

/** What a note draws that has to be fetched or made first: its pictures, formulas, diagrams and code. */
export function noteNeeds(body: string): { pictures: { src: string; alt: string }[]; math: boolean; diagrams: string[]; code: boolean } {
  const pictures = new Map<string, string>()
  const diagrams = new Set<string>()
  let math = false
  let code = false
  const inline = (nodes: InlineNode[]) => {
    for (const n of nodes) {
      if (n.type === 'image' && attachmentRef(n.src)) pictures.set(n.src, pictures.get(n.src) || n.alt)
      else if (n.type === 'inlineComponent' && n.tagName === MATH_TAG) math = true
      if ('children' in n && Array.isArray(n.children)) inline(n.children as InlineNode[])
    }
  }
  const block = (nodes: BlockNode[]) => {
    for (const n of nodes) {
      switch (n.type) {
        case 'heading':
        case 'paragraph':
          inline(n.children)
          break
        case 'code':
          code = true
          break
        case 'list':
          for (const item of n.items) block(item.children)
          break
        case 'blockquote':
        case 'callout':
          block(n.children)
          break
        case 'table':
          for (const cell of [...n.header, ...n.rows.flat()]) inline(cell.children)
          break
        case 'footnotes':
          for (const item of n.items) block(item.children)
          break
        case 'component':
          if (n.tagName === MATH_BLOCK_TAG) math = true
          else if (n.tagName === DIAGRAM_TAG) diagrams.add(n.attributes.source)
          else block(n.children)
      }
    }
  }
  block(parse(body).children)
  return { pictures: [...pictures].map(([src, alt]) => ({ src, alt })), math, diagrams: [...diagrams], code }
}

const isWeb = (href: string) => /^(?:https?:|mailto:)/i.test(href)

/** The renderer's hooks that decide what the HTML may point at. */
function hooks(assets: NoteAssets): MarkdownExtension {
  const img = (p: Picture, alt: string, cls?: string) =>
    `<img src="${esc(p.url)}" alt="${esc(alt)}"${p.width ? ` width="${p.width}"` : ''}${p.height ? ` height="${p.height}"` : ''}${cls ? ` class="${cls}"` : ''}>`
  const leftOut = (alt: string) => `<span class="nf-left-out">[${esc(alt || assets.words.picture)}]</span>`
  return {
    name: 'noteflare-export',
    renderHtml(node, ctx) {
      switch (node.type) {
        case 'image': {
          if (attachmentRef(node.src)) {
            const p = assets.picture?.(node.src)
            return p ? img(p, node.alt) : leftOut(node.alt)
          }
          // A picture from another site would be fetched by whoever opens the page: a link instead.
          return isWeb(node.src) ? `<a href="${esc(node.src)}" rel="noopener noreferrer">${esc(node.alt || node.src)}</a>` : leftOut(node.alt)
        }
        case 'link': {
          const text = node.children.map(ctx.renderInline).join('')
          // A file is named, not linked: its address means nothing outside NoteFlare.
          if (attachmentRef(node.href)) return `<span class="nf-file">${text}</span>`
          if (parseNoteHref(node.href, HERE)) return `<span class="nf-note-link">${text}</span>`
          if (!isWeb(node.href) && !node.href.startsWith('#')) return text
          return undefined
        }
        case 'inlineComponent':
          if (node.tagName !== MATH_TAG) return undefined
          return assets.math?.(node.attributes.tex, false) ?? `<code>$${esc(node.attributes.tex)}$</code>`
        case 'component':
          if (node.tagName === MATH_BLOCK_TAG) {
            const html = assets.math?.(node.attributes.tex, true)
            return html ? `<div class="nf-math">${html}</div>` : `<pre><code>${esc(node.attributes.tex)}</code></pre>`
          }
          if (node.tagName === DIAGRAM_TAG) {
            const p = assets.diagram?.(node.attributes.source)
            return p ? `<figure class="nf-diagram">${img(p, assets.words.diagram)}</figure>` : `<pre><code>${esc(node.attributes.source)}</code></pre>`
          }
          return undefined
      }
      return undefined
    },
  }
}

/** The note as HTML: its title as a heading, then its text. Loads nothing the assets didn't provide. */
export function noteHtml(note: Pick<Note, 'title' | 'body'>, assets: NoteAssets): string {
  const title = note.title.trim() ? `<h1 class="nf-title">${esc(note.title.trim())}</h1>\n` : ''
  const body = renderHtml(parse(note.body), { frontmatter: false, extensions: [hooks(assets)], highlighter: assets.highlighter })
  return title + body
}

/**
 * Styles for a note on paper or in a page of its own: always light, whatever the app's theme or the
 * note's color, scoped to `.nf-note` so they can sit inside the app while printing.
 */
export const NOTE_CSS = `
.nf-note { color: #1c1b1a; background: #fff; font: 15px/1.6 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; overflow-wrap: anywhere; }
.nf-note > * + * { margin-top: 0.6em; }
.nf-note h1, .nf-note h2, .nf-note h3, .nf-note h4, .nf-note h5, .nf-note h6 { font-weight: 600; line-height: 1.3; margin: 1em 0 0.4em; }
.nf-note .nf-title { font-size: 1.6em; margin-top: 0; }
.nf-note h1 { font-size: 1.35em; } .nf-note h2 { font-size: 1.2em; } .nf-note h3 { font-size: 1.05em; } .nf-note h4, .nf-note h5, .nf-note h6 { font-size: 1em; }
.nf-note p, .nf-note ul, .nf-note ol, .nf-note pre, .nf-note blockquote, .nf-note table, .nf-note figure { margin: 0.5em 0; }
.nf-note ul, .nf-note ol { padding-left: 1.4em; }
.nf-note li:has(> input[type=checkbox]) { list-style: none; margin-left: -1.4em; }
.nf-note li > input[type=checkbox] { margin: 0 0.4em 0 0; vertical-align: -0.1em; }
.nf-note a { color: #0b57d0; }
.nf-note blockquote { border-left: 3px solid #d0cdc8; padding-left: 0.8em; color: #57534e; }
.nf-note code { font: 0.875em ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background: #f1efec; border-radius: 4px; padding: 0.1em 0.3em; }
.nf-note pre { background: #f6f5f3; border: 1px solid #e7e4df; border-radius: 6px; padding: 0.7em 0.9em; overflow-x: auto; white-space: pre-wrap; }
.nf-note pre code { background: none; padding: 0; font-size: 0.85em; }
.nf-note table { border-collapse: collapse; } .nf-note th, .nf-note td { border: 1px solid #d0cdc8; padding: 0.3em 0.6em; text-align: left; }
.nf-note hr { border: 0; border-top: 1px solid #d0cdc8; margin: 1.2em 0; }
.nf-note img { max-width: 100%; height: auto; }
.nf-note figure { margin-left: 0; margin-right: 0; }
.nf-note .nf-math { overflow-x: auto; }
.nf-note .nf-left-out, .nf-note .nf-file { color: #57534e; }
.nf-note .nf-file::before { content: "📎 "; }
.nf-note .th-attr, .nf-note .th-heading, .nf-note .th-literal, .nf-note .th-number, .nf-note .th-property { color: #0550ae; }
.nf-note .th-command, .nf-note .th-function, .nf-note .th-operator { color: #6d36c5; }
.nf-note .th-comment, .nf-note .th-meta { color: #515a63; }
.nf-note .th-comment { font-style: italic; }
.nf-note .th-deleted, .nf-note .th-keyword { color: #b50017; }
.nf-note .th-inserted { color: #00671f; }
.nf-note .th-link { color: #0052c1; }
.nf-note .th-selector, .nf-note .th-tag { color: #116329; }
.nf-note .th-string { color: #00654c; }
.nf-note .th-code-inline, .nf-note .th-type, .nf-note .th-variable { color: #953800; }
`

/**
 * A note as one web page: its own styles, pictures inside it, and a content policy that lets it load
 * nothing at all. `leftOut` names what was too large to include.
 */
export function webPage(note: Pick<Note, 'title' | 'body'>, assets: NoteAssets, opts: { lang: string; leftOut?: string }): string {
  const name = note.title.trim() || firstLine(note.body) || 'NoteFlare'
  return [
    '<!DOCTYPE html>',
    `<html lang="${esc(opts.lang)}">`,
    '<head>',
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="referrer" content="no-referrer">',
    `<title>${esc(name)}</title>`,
    `<style>body { margin: 0; background: #fff; } main { max-width: 44rem; margin: 0 auto; padding: 2.5rem 1.25rem 4rem; }${NOTE_CSS}</style>`,
    '</head>',
    '<body>',
    `<main class="nf-note">\n${noteHtml(note, assets)}\n${opts.leftOut ? `<p class="nf-left-out">${esc(opts.leftOut)}</p>\n` : ''}</main>`,
    '</body>',
    '</html>',
    '',
  ].join('\n')
}

/** A note's Markdown for the clipboard: its title as a heading, then its text. */
export const noteMarkdown = (note: Pick<Note, 'title' | 'body'>) => (note.title.trim() ? `# ${note.title.trim()}\n\n${note.body}` : note.body)

/** What a note's file is called: its title, else its first line. */
export const noteFileName = (note: Pick<Note, 'title' | 'body' | 'id'>) => safeName(note.title.trim() || firstLine(note.body) || note.id.slice(0, 8))

// ---------------------------------------------------------------- loading what the HTML draws (browser)

/** Bytes as a `data:` address. */
export function dataUrl(bytes: Uint8Array, type: string): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return `data:${type};base64,${btoa(bin)}`
}

export interface LoadedAssets {
  assets: NoteAssets
  /** Pictures too large to include, by their description. */
  leftOut: string[]
  /** Pictures that couldn't be loaded (offline, deleted). */
  missing: number
}

/**
 * Fetch and decrypt the note's pictures (a video's still frame), and load the formula, diagram and
 * code drawers it needs. `math`: MathML only for a page of its own, HTML too for printing in the app.
 */
export async function loadAssets(note: Pick<Note, 'body'>, dek: CryptoKey | null, opts: { math: 'mathml' | 'htmlAndMathml'; words: NoteAssets['words'] }): Promise<LoadedAssets> {
  const needs = noteNeeds(note.body)
  const pictures = new Map<string, Picture>()
  const leftOut: string[] = []
  let missing = 0
  await Promise.all(
    needs.pictures.map(async ({ src, alt }) => {
      const ref = attachmentRef(src)!
      const size = attachmentSize(src)
      try {
        if (!dek) throw new Error('locked')
        let bytes: Uint8Array
        let type: string
        if (attachmentMotion(src) === 'video') {
          // A video is its still frame.
          const thumb = attachmentThumbId(src)
          if (!thumb) throw new Error('no still')
          ;({ bytes, type } = await loadImage(dek, thumb, undefined, 'thumb'))
        } else if (ref.v2) {
          if ((await storedSize(ref.id)) > EXPORT_MAX_PICTURE) return void leftOut.push(alt || opts.words.picture)
          ;({ bytes, type } = await loadMedia(dek, ref.id))
        } else ({ bytes, type } = await loadImage(dek, ref.id))
        if (bytes.length > EXPORT_MAX_PICTURE) return void leftOut.push(alt || opts.words.picture)
        pictures.set(src, { url: dataUrl(bytes, type), width: size?.w, height: size?.h })
      } catch {
        missing++
      }
    }),
  )
  const [math, diagrams, highlighter] = await Promise.all([
    needs.math ? import('./mathRender').then((m) => m.renderMath).catch(() => null) : null,
    needs.diagrams.length
      ? import('./mermaid').then(async ({ drawDiagram }) => {
          const out = new Map<string, Picture>()
          for (const source of needs.diagrams) {
            // Paper is white: always the light drawing.
            const d = await drawDiagram(source, false).catch(() => null)
            if (d) out.set(source, { url: d.url, width: d.width, height: d.height })
          }
          return out
        })
      : null,
    needs.code ? import('./highlight').then((m) => m.highlightCode).catch(() => undefined) : undefined,
  ])
  return {
    assets: {
      picture: (src) => pictures.get(src) ?? null,
      math: math
        ? (tex, display) => {
            try {
              return math(tex, display, opts.math)
            } catch {
              return null
            }
          }
        : undefined,
      diagram: diagrams ? (source) => diagrams.get(source) ?? null : undefined,
      highlighter: highlighter ?? undefined,
      words: opts.words,
    },
    leftOut,
    missing,
  }
}

// ---------------------------------------------------------------- Markdown with its files

export interface MarkdownZip {
  zip: Uint8Array<ArrayBuffer>
  /** Attachments that couldn't be loaded, and ones left out for their size. */
  missing: number
  leftOut: number
}

/**
 * Notes as Markdown in a .zip, with the files they use in `<root>/attachments/` (links rewritten to
 * them), as the full export writes it. Files over `maxFile`, or past `maxTotal` in all, stay out:
 * the archive is built in memory.
 */
export async function markdownZip(
  notes: Note[],
  dek: CryptoKey | null,
  opts: { root: string; folderOf?: (n: Note) => string[]; maxFile: number; maxTotal: number; notebook?: string | null },
): Promise<MarkdownZip> {
  const files: ZipEntry[] = []
  const names = new Map<string, string>()
  let missing = 0
  let leftOut = 0
  let total = 0
  const refs = new Map(notes.flatMap((n) => attachmentRefs(n.body)).map((r) => [r.id, r]))
  for (const ref of refs.values()) {
    try {
      if (!dek) throw new Error('locked')
      if (ref.v2) {
        const size = await storedSize(ref.id)
        if (size > opts.maxFile || total + size > opts.maxTotal) {
          leftOut++
          continue
        }
      }
      const file = await loadAttachment(dek, ref)
      names.set(ref.id, attachmentExportName(ref.id, file))
      files.push({ name: `${opts.root}/attachments/${names.get(ref.id)}`, data: file.bytes })
      total += file.bytes.length
    } catch {
      missing++
    }
  }
  const zip = makeZip([...markdownEntries(notes, opts.root, names, opts.folderOf, opts.notebook ?? null), ...files])
  return { zip, missing, leftOut }
}

/** One note as Markdown: a .md file, or a .zip with its pictures and files when it has any. */
export async function noteMarkdownFile(
  note: Note,
  dek: CryptoKey | null,
  folder: string[] = [],
): Promise<{ name: string; data: BlobPart; type: string; missing: number; leftOut: number }> {
  const name = noteFileName(note)
  if (!attachmentRefs(note.body).length) return { name: `${name}.md`, data: toMarkdownFile(note, folder), type: 'text/markdown', missing: 0, leftOut: 0 }
  const { zip, missing, leftOut } = await markdownZip([note], dek, { root: name, folderOf: () => folder, maxFile: EXPORT_MAX_PICTURE, maxTotal: 200 * 1024 * 1024 })
  return { name: `${name}.zip`, data: zip, type: 'application/zip', missing, leftOut }
}
