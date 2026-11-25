import { describe, expect, it } from 'vitest'
import { attachmentLines, removeAttachment } from '../src/lib/attachmentLines'

const A = '11111111-2222-4333-8444-555555555555'
const B = '22222222-3333-4444-8555-666666666666'
const img = `![beach](/api/files/${A}#w=1440&h=900&t=${B})`
const file = `[report.pdf (2 MB)](/api/files/${B})`

describe('attachmentLines', () => {
  it('lists images and files in order, with their line', () => {
    const body = `Trip\n${img}\nNotes\n${file}`
    const lines = attachmentLines(body)
    expect(lines.map((l) => [l.kind, l.name, l.size])).toEqual([
      ['image', 'beach', undefined],
      ['file', 'report.pdf', '2 MB'],
    ])
    expect(body.slice(lines[0].from, lines[0].to)).toBe(img)
    expect(body.slice(lines[1].from, lines[1].to)).toBe(file)
  })
  it('ignores links that are not attachments', () => {
    expect(attachmentLines('![x](https://example.com/a.png) [y](/api/files/nope)')).toEqual([])
  })
})

describe('removeAttachment', () => {
  it('removes exactly that line, in the middle or at the end', () => {
    const body = `Trip\n${img}\nNotes\n${file}`
    const [image, doc] = attachmentLines(body)
    expect(removeAttachment(body, image)).toBe(`Trip\nNotes\n${file}`)
    expect(removeAttachment(body, doc)).toBe(`Trip\n${img}\nNotes`)
    expect(removeAttachment(img, attachmentLines(img)[0])).toBe('')
  })
  it('keeps the rest of a line that holds more than the reference', () => {
    const body = `See ${img} here\nnext`
    expect(removeAttachment(body, attachmentLines(body)[0])).toBe('See here\nnext')
  })
})
