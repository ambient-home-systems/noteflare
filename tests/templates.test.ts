import { describe, expect, it } from 'vitest'
import { en } from '../src/i18n/en'
import { de } from '../src/i18n/de'
import { es } from '../src/i18n/es'
import { fr } from '../src/i18n/fr'
import { pt } from '../src/i18n/pt'
import { vi } from '../src/i18n/vi'
import { isFiled, isNote, isTemplate, TEMPLATE_KIND } from '../src/lib/kinds'
import { emptyNote, type Note } from '../src/lib/noteModel'
import { fillPlaceholders, liveTemplates, noteFromTemplate, STARTERS, starterTemplate, templateFromNote, templateName } from '../src/lib/templates'
import { editorMoreActions, noteActions, type ActionContext } from '../src/lib/noteActions'
import { markdownEntries } from '../src/lib/exportNotes'
import { parseMarkdown } from '../src/lib/importMarkdown'
import type { MessageKey } from '../src/i18n/en'

const note = (patch: Partial<Note>): Note => ({ ...emptyNote(), ...patch })
// Monday 30 November 2026, 14:05 in the test's time zone.
const NOW = new Date(2026, 10, 30, 14, 5)

describe('placeholders', () => {
  it('fills in the date, time and weekday in the language given', () => {
    expect(fillPlaceholders('{{date}}', NOW, 'en-US').text).toBe('November 30, 2026')
    expect(fillPlaceholders('{{weekday}}', NOW, 'en-US').text).toBe('Monday')
    expect(fillPlaceholders('{{weekday}}', NOW, 'de-DE').text).toBe('Montag')
    expect(fillPlaceholders('{{time}}', NOW, 'en-US').text).toMatch(/^2:05\sPM$/)
    expect(fillPlaceholders('Notes {{ date }}', NOW, 'fr-FR').text).toBe('Notes 30 novembre 2026')
  })

  it('takes out {{cursor}} and says where it was; a second one just goes', () => {
    expect(fillPlaceholders('A: {{cursor}}\nB', NOW, 'en-US')).toEqual({ text: 'A: \nB', cursor: 3 })
    expect(fillPlaceholders('{{date}} {{cursor}}x{{cursor}}', NOW, 'en-US')).toEqual({ text: 'November 30, 2026 x', cursor: 18 })
    expect(fillPlaceholders('no caret', NOW, 'en-US').cursor).toBeNull()
  })

  it('leaves anything else in braces alone: nothing else is replaced, nothing runs', () => {
    const text = '{{name}} {{constructor}} {{ date.toString() }} {date} {{DATE}} ${1+1}'
    expect(fillPlaceholders(text, NOW, 'en-US').text).toBe(text)
  })

  it('falls back to the device’s format for a language Intl doesn’t know', () => {
    expect(fillPlaceholders('{{weekday}}', NOW, 'not a locale!').text).toBeTruthy()
  })
})

describe('a note from a template', () => {
  const tpl = templateFromNote({ title: 'Standup {{date}}', body: '- {{cursor}}\n- [ ] ', color: 'sky', labels: ['work'] })

  it('takes the title, text, color and labels, and keeps where the new note lives', () => {
    const base = note({ category: 'c1', labels: ['shown'], archived: true })
    const { note: made, caret } = noteFromTemplate(base, tpl, NOW, 'en-US')
    expect(made).toMatchObject({ id: base.id, title: 'Standup November 30, 2026', body: '- \n- [ ] ', color: 'sky', category: 'c1', archived: true })
    expect(made.labels).toEqual(['shown', 'work'])
    expect(made.kind).toBeUndefined()
    expect(caret).toBe(2)
  })

  it('keeps a title already given, and the note’s color when the template has none', () => {
    const { note: made } = noteFromTemplate(note({ title: 'Mine', color: 'rose' }), { ...tpl, color: 'default' }, NOW, 'en-US')
    expect(made.title).toBe('Mine')
    expect(made.color).toBe('rose')
  })

  it('a template takes nothing but title, text, color and labels from its note', () => {
    const from = note({ title: 'T', body: 'B', color: 'sage', labels: ['a'], category: 'c', pinned: true, archived: true, reminder: 5 })
    const made = templateFromNote(from)
    expect(made).toMatchObject({ kind: TEMPLATE_KIND, title: 'T', body: 'B', color: 'sage', labels: ['a'], pinned: false, archived: false })
    expect(made.id).not.toBe(from.id)
    expect(made.category).toBeUndefined()
    expect(made.reminder).toBeUndefined()
    made.labels.push('b')
    expect(from.labels).toEqual(['a'])
  })
})

describe('the template kind', () => {
  const tpl = templateFromNote({ title: 'T', body: '', color: 'default', labels: [] })

  it('is not a note, so the board, search, Reminders, label counts and the SDK leave it out', () => {
    expect(isTemplate(tpl)).toBe(true)
    expect(isNote(tpl)).toBe(false)
    expect(isFiled(tpl)).toBe(false)
  })

  it('lists live templates by name, never notes or trashed ones', () => {
    const items = [
      note({ title: 'a note' }),
      { ...templateFromNote({ title: 'Zebra', body: '', color: 'default', labels: [] }) },
      { ...templateFromNote({ title: 'apple 10', body: '', color: 'default', labels: [] }) },
      { ...templateFromNote({ title: 'apple 9', body: '', color: 'default', labels: [] }) },
      { ...templateFromNote({ title: 'gone', body: '', color: 'default', labels: [] }), trashedAt: 1 },
    ]
    expect(liveTemplates(items, 'en').map((n) => n.title)).toEqual(['apple 9', 'apple 10', 'Zebra'])
  })

  it('is named without its placeholders, or by its first line', () => {
    expect(templateName({ title: 'Journal — {{date}}', body: '' })).toBe('Journal')
    expect(templateName({ title: '{{weekday}}', body: '## Plan\nmore' })).toBe('Plan')
    expect(templateName({ title: '', body: '' })).toBe('')
  })
})

describe('starters', () => {
  const langs = { en, de, es, fr, pt, vi } as Record<string, Record<string, string>>

  it.each(Object.keys(langs))('%s has every starter, with a caret', (lang) => {
    for (const id of STARTERS) {
      expect(langs[lang][`tpl.st.${id}.title`], `${lang} ${id}`).toBeTruthy()
      expect(langs[lang][`tpl.st.${id}.body`], `${lang} ${id}`).toContain('{{cursor}}')
    }
  })

  it('becomes a template only when added', () => {
    const made = starterTemplate('shopping', (k: MessageKey) => en[k])
    expect(made).toMatchObject({ kind: TEMPLATE_KIND, title: 'Shopping list', color: 'sage' })
  })
})

describe('actions on a template', () => {
  const base: ActionContext = { trashed: false, readOnly: false, inProtected: false, demo: false, canMove: true }

  it('only color and Move to trash: no pin, archive, reminder, folder, move, share or history', () => {
    expect(noteActions({ ...base, template: true })).toEqual(['color', 'trash'])
    expect(editorMoreActions({ ...base, template: true, history: true, saveTemplate: true, find: true })).toEqual(['find', 'trash'])
    expect(noteActions({ ...base, template: true, readOnly: true })).toEqual([])
    expect(noteActions({ ...base, template: true, trashed: true })).toEqual(['restore', 'deleteForever'])
  })

  it('a note offers Save as template after Copy, but not to a viewer or in the trash', () => {
    const more = editorMoreActions({ ...base, saveTemplate: true })
    expect(more[more.indexOf('copy') + 1]).toBe('saveTemplate')
    expect(editorMoreActions({ ...base, saveTemplate: true, readOnly: true })).not.toContain('saveTemplate')
    expect(editorMoreActions({ ...base, saveTemplate: true, trashed: true })).not.toContain('saveTemplate')
    expect(editorMoreActions(base)).not.toContain('saveTemplate')
  })
})

describe('Markdown export and import', () => {
  const tpl: Note = { ...templateFromNote({ title: 'Weekly {{date}}', body: '- {{cursor}}', color: 'lilac', labels: ['review'] }), pinned: true }
  const plain = note({ title: 'Weekly', body: '- {{cursor}}', category: 'c1' })

  it('writes templates to Templates/ with kind: template, and no folder', () => {
    const [t, n] = markdownEntries([tpl, plain], 'NoteFlare', undefined, () => ['Work'])
    expect(t.name).toBe('NoteFlare/Templates/Weekly {{date}}.md')
    const text = new TextDecoder().decode(t.data)
    expect(text).toContain('kind: template')
    expect(text).not.toContain('category:')
    expect(n.name).toBe('NoteFlare/Work/Weekly.md')
    expect(new TextDecoder().decode(n.data)).not.toContain('kind:')
  })

  it('reads a template back as a template, without its folder as a label or a pin', () => {
    const [entry] = markdownEntries([tpl])
    const back = parseMarkdown(entry.name, new TextDecoder().decode(entry.data))
    expect(back).toMatchObject({ kind: TEMPLATE_KIND, title: 'Weekly {{date}}', body: '- {{cursor}}', color: 'lilac', labels: ['review'], pinned: false, archived: false })
    expect(back.categoryPath).toBeUndefined()
  })
})
