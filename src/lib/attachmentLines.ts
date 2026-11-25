/**
 * The attachments a note's text refers to, line by line, for the editor's Attachments strip:
 * `![photo](/api/files/<id>#…)` (an image or video) and `[report.pdf (2 MB)](/api/files/<id>)`
 * (a file). Nothing about the format changes: the strip only reads these lines, and Remove takes
 * out exactly the line it shows (the orphan clean-up deals with the stored file later).
 */
const ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const REF = new RegExp(`(!?)\\[([^\\]\\n]*)\\]\\((/api/(?:blobs|files)/${ID}(?:#[\\w=&.-]*)?)\\)`, 'gi')

export interface AttachmentLine {
  /** Where its line starts and ends in the text (the end excludes the newline). */
  from: number
  to: number
  /** An image (or video) shown in the note, or a file to download. */
  kind: 'image' | 'file'
  src: string
  /** The image's description, or the file's name (without its size). */
  name: string
  /** A file's size as written in its link ("2 MB"), if any. */
  size?: string
}

/** Every attachment reference, in order, with the line it's on. */
export function attachmentLines(body: string): AttachmentLine[] {
  const out: AttachmentLine[] = []
  for (const m of body.matchAll(REF)) {
    const at = m.index ?? 0
    const from = body.lastIndexOf('\n', at - 1) + 1
    const end = body.indexOf('\n', at)
    const to = end === -1 ? body.length : end
    if (m[1]) out.push({ from, to, kind: 'image', src: m[3], name: m[2].trim() })
    else {
      const sized = /^(.*?)\s*\(([^()]+)\)$/.exec(m[2].trim())
      out.push({ from, to, kind: 'file', src: m[3], name: (sized ? sized[1] : m[2]).trim(), ...(sized && { size: sized[2] }) })
    }
  }
  return out
}

/**
 * The text without one attachment's reference: its whole line when that's all the line holds,
 * else only the reference. No blank line is left behind where the line was.
 */
export function removeAttachment(body: string, line: AttachmentLine): string {
  const text = body.slice(line.from, line.to)
  const ref = text.indexOf(line.src)
  const start = text.lastIndexOf('[', ref) - (text[text.lastIndexOf('[', ref) - 1] === '!' ? 1 : 0)
  const end = text.indexOf(')', ref + line.src.length) + 1
  const rest = (text.slice(0, start) + text.slice(end)).trim()
  if (rest) return body.slice(0, line.from) + (text.slice(0, start) + text.slice(end)).replace(/ {2,}/g, ' ').trimEnd() + body.slice(line.to)
  // The whole line goes, with its newline (or the one before it, on the last line).
  if (line.to < body.length) return body.slice(0, line.from) + body.slice(line.to + 1)
  return body.slice(0, Math.max(0, line.from - 1)) + body.slice(line.to)
}
