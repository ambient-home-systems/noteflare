import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { parseMarkdown } from '@tanstack/markdown/parser'
import { NoteMarkdown } from '../src/components/NoteMarkdown'

const draw = (source: string) => renderToStaticMarkup(createElement(NoteMarkdown, { source }))

describe('a note that starts with ---', () => {
  // With the library's default (front matter on), everything from a first line of `---` to the next
  // `---` is taken out of the document: the note looked as if it had lost that text.
  const body = '---\n\n# one\n\ntext\n\n---\n\n# two'

  it('keeps the text between the two rules, parsed with the options NoteMarkdown uses', () => {
    const kinds = parseMarkdown(body, { frontmatter: false }).children.map((n) => n.type)
    expect(kinds).toEqual(['thematicBreak', 'heading', 'paragraph', 'thematicBreak', 'heading'])
    // What the library does when the option is left out, so this test says why the option is there.
    expect(parseMarkdown(body).children.map((n) => n.type)).toEqual(['heading'])
  })

  it('is drawn whole by NoteMarkdown, the leading --- as a rule', () => {
    expect(draw(body).replace(/ id="[^"]*"/g, '')).toBe('<div class="md"><hr/><h1>one</h1><p>text</p><hr/><h1>two</h1></div>')
  })

  it('draws the same with a byte order mark or Windows line ends', () => {
    for (const source of ['﻿' + body, body.replace(/\n/g, '\r\n')]) {
      const html = draw(source)
      expect(html).toContain('one')
      expect(html).toContain('text')
      expect(html.match(/<hr\/>/g)).toHaveLength(2)
    }
  })

  it('shows YAML left at the top of a body as text between two rules, not as nothing', () => {
    const html = draw('---\ntitle: Plan\ntags: [a, b]\n---\nbody')
    expect(html).toContain('title: Plan')
    expect(html).toContain('tags: [a, b]')
    expect(html).toContain('body')
    expect(html.match(/<hr\/>/g)).toHaveLength(2)
  })
})
