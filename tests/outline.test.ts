import { describe, expect, it } from 'vitest'
import { parseMarkdown } from '@tanstack/markdown/parser'
import { alignHeadings, hasOutline, headingText, markedRow, outlineRows, parseOutline, type Heading } from '../src/lib/outline'

const levels = (md: string) => parseOutline(md).map((h) => `${h.level}:${h.text}`)

describe('parseOutline finds headings', () => {
  it('finds # to ###### with their levels, and nothing else that has a #', () => {
    const md = ['# One', '## Two', '### Three', '#### Four', '##### Five', '###### Six', '####### Seven', '#tag', 'a line with # in it'].join('\n\n')
    expect(levels(md)).toEqual(['1:One', '2:Two', '3:Three', '4:Four', '5:Five', '6:Six'])
  })

  it('drops closing #s, keeps a # stuck to a word, and counts a bare # as an empty heading', () => {
    const hs = parseOutline('## B ##\n\n### C#\n\n#\n\n# D')
    expect(hs.map((h) => [h.level, h.text, h.index])).toEqual([
      [2, 'B', 0],
      [3, 'C#', 1],
      [1, '', 2],
      [1, 'D', 3],
    ])
  })

  it('looks at nothing inside fenced code', () => {
    expect(levels('```\n# no\n```\n# yes')).toEqual(['1:yes'])
    expect(levels('~~~\n# no\n~~~\n# yes')).toEqual(['1:yes'])
    expect(levels('````\n# no\n```\n# still no\n````\n# yes')).toEqual(['1:yes'])
    expect(levels('~~~\n# no\n```\n# still no\n~~~\n# yes')).toEqual(['1:yes'])
    expect(levels('# before\n```js\n# no\n# never closed')).toEqual(['1:before'])
  })

  it('reads a heading without its Markdown', () => {
    expect(levels('# **Bold** and `code` and [link](https://x.y) ![img](/api/files/a) \\# esc')).toEqual(['1:Bold and code and link img # esc'])
    expect(levels('# snake_case_name')).toEqual(['1:snake_case_name'])
    expect(headingText('`c*d*e` \\*kept\\*')).toBe('c*d*e *kept*')
    expect(headingText('_it_ and __bold__ and ~~gone~~')).toBe('it and bold and gone')
  })

  it('knows where each heading line starts and ends', () => {
    for (const nl of ['\n', '\r\n']) {
      const body = ['# First', 'text', '', '## Second ##', 'more', '### Last'].join(nl)
      const hs = parseOutline(body)
      expect(hs.map((h) => body.slice(h.offset, h.end))).toEqual(['# First', '## Second ##', '### Last'])
    }
  })

  it('leaves out headings inside a quote or a list item', () => {
    expect(levels('> # quoted\n\n- # listed\n\n# kept')).toEqual(['1:kept'])
    expect(levels('- item\n  # under the item\n\n# after')).toEqual(['1:after'])
    expect(levels('- item\n\n  # under after a blank\n\n# after')).toEqual(['1:after'])
  })

  it('takes a first line of --- as a rule, not as front matter to skip', () => {
    const body = '---\n# between\n---\n# after'
    expect(levels(body)).toEqual(['1:between', '1:after'])
    expect(parseOutline(body).map((h) => body.slice(h.offset, h.end))).toEqual(['# between', '# after'])
    expect(levels('---\n# no closing rule')).toEqual(['1:no closing rule'])
  })

  it('needs three headings with text for Contents', () => {
    expect(hasOutline(parseOutline('# a\n# b\n#'))).toBe(false)
    expect(hasOutline(parseOutline('# a\n# b\n# c'))).toBe(true)
  })
})

/** A fixed linear congruential generator, so a failure repeats. */
function random(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

interface MdNode {
  type: string
  depth?: number
  value?: string
  children?: MdNode[]
}
const nodeText = (n: MdNode): string => (n.type === 'text' || n.type === 'inlineCode' ? (n.value ?? '') : (n.children ?? []).map(nodeText).join(''))

describe('parseOutline and the renderer', () => {
  it('finds the same top-level headings as the renderer draws, in the same order', () => {
    const rnd = random(20261130)
    const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)]
    const spaces = (max: number) => ' '.repeat(Math.floor(rnd() * (max + 1)))
    const hashes = () => '#'.repeat(1 + Math.floor(rnd() * 6))
    const makers: ((n: number) => string)[] = [
      (n) => `${spaces(6)}${hashes()} H${n}`,
      (n) => `${hashes()} H${n} ${'#'.repeat(1 + Math.floor(rnd() * 3))}`,
      () => '',
      () => '',
      (n) => `${spaces(8)}- item ${n}`,
      (n) => `${spaces(8)}${1 + Math.floor(rnd() * 3)}. item ${n}`,
      (n) => `- # H${n}`,
      (n) => `> quote ${n}`,
      (n) => `> # H${n}`,
      (n) => `${spaces(8)}plain ${n}`,
      () => pick(['```', '~~~', '````', '```js']),
      () => pick(['---', '***', '- - -']),
      () => '| a | b |',
      () => '| --- | --- |',
      () => '#',
      () => '## ',
      () => '#tag',
      () => '####### seven',
    ]
    for (let note = 0; note < 5000; note++) {
      const count = 1 + Math.floor(rnd() * 14)
      const lines = Array.from({ length: count }, (_, n) => pick(makers)(n))
      if (rnd() < 0.15) lines.unshift('---')
      const md = lines.join(rnd() < 0.2 ? '\r\n' : '\n')
      // The options NoteMarkdown passes: a first line of `---` is a rule, not front matter.
      const drawn = (parseMarkdown(md, { frontmatter: false }).children as MdNode[]).filter((n) => n.type === 'heading').map((n) => `${n.depth}:${nodeText(n).trim()}`)
      expect(levels(md), JSON.stringify(md)).toEqual(drawn)
    }
  })
})

const H = (level: number, text: string, index: number): Heading => ({ level, text, index, offset: 0, end: 0 })

describe('outlineRows', () => {
  it('indents by nesting, not by level', () => {
    const rows = outlineRows([H(1, 'A', 0), H(3, 'B', 1), H(2, 'C', 2)], new Set())
    expect(rows.map((r) => r.depth)).toEqual([0, 1, 1])
    expect(rows.map((r) => r.parent)).toEqual([true, false, false])
  })

  it('starts at depth 0 when the first heading is ##', () => {
    expect(outlineRows([H(2, 'A', 0), H(3, 'B', 1), H(2, 'C', 2)], new Set()).map((r) => r.depth)).toEqual([0, 1, 0])
  })

  it('leaves out headings without text', () => {
    expect(outlineRows([H(1, 'A', 0), H(1, '', 1), H(1, 'B', 2)], new Set()).map((r) => r.heading.index)).toEqual([0, 2])
  })

  it('hides what is under a folded heading and nothing else', () => {
    const hs = [H(1, 'A', 0), H(2, 'A1', 1), H(3, 'A1a', 2), H(1, 'B', 3), H(2, 'B1', 4)]
    const key = outlineRows(hs, new Set())[0].key
    const rows = outlineRows(hs, new Set([key, 'gone:key:0']))
    expect(rows.map((r) => r.heading.text)).toEqual(['A', 'B', 'B1'])
    expect(rows[0].folded).toBe(true)
    expect(outlineRows(hs, new Set(['gone:key:0'])).length).toBe(5)
  })

  it('folds two headings with the same words separately, and keeps no words in a key', () => {
    const hs = [H(1, 'Budget', 0), H(2, 'x', 1), H(1, 'Budget', 2), H(2, 'y', 3)]
    const keys = outlineRows(hs, new Set()).map((r) => r.key)
    expect(keys[0]).not.toBe(keys[2])
    for (const k of keys) expect(k).not.toContain('Budget')
    expect(outlineRows(hs, new Set([keys[2]])).map((r) => r.heading.text)).toEqual(['Budget', 'x', 'Budget'])
  })
})

describe('markedRow', () => {
  const hs = [H(1, 'A', 0), H(2, 'A1', 1), H(1, '', 2), H(1, 'B', 3)]
  it('marks the heading in view', () => {
    expect(markedRow(outlineRows(hs, new Set()), 1)?.heading.text).toBe('A1')
  })
  it('marks the folded heading above a hidden one', () => {
    const key = outlineRows(hs, new Set())[0].key
    expect(markedRow(outlineRows(hs, new Set([key])), 1)?.heading.text).toBe('A')
  })
  it('marks the listed heading before an empty one', () => {
    expect(markedRow(outlineRows(hs, new Set()), 2)?.heading.text).toBe('A1')
  })
  it('marks nothing when nothing is in view', () => {
    expect(markedRow(outlineRows(hs, new Set()), null)).toBeNull()
  })
})

describe('alignHeadings', () => {
  it('matches one to one when the counts agree', () => {
    expect(alignHeadings([H(1, 'a', 0), H(2, 'b', 1)], [H(3, 'x', 0), H(3, 'y', 1)])).toEqual([0, 1])
  })
  it('matches by level and words, in order, when they do not', () => {
    const parsed = [H(1, 'A', 0), H(2, 'B', 1), H(1, 'C', 2)]
    const drawn = [H(1, 'A', 0), H(1, 'Extra', 1), H(2, 'B', 2), H(1, 'C', 3)]
    expect(alignHeadings(parsed, drawn)).toEqual([0, 2, 3])
  })
  it('gives -1 for a heading that is not drawn', () => {
    expect(alignHeadings([H(1, 'A', 0), H(1, 'Missing', 1), H(1, 'C', 2)], [H(1, 'A', 0), H(1, 'C', 1)])).toEqual([0, -1, 1])
  })
})
