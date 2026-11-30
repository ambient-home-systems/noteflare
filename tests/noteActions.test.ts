import { describe, expect, it } from 'vitest'
import { editorMoreActions, noteActions, type ActionContext } from '../src/lib/noteActions'

const base: ActionContext = { trashed: false, readOnly: false, inProtected: false, demo: false, canMove: true }

describe('noteActions', () => {
  it('lists everything for your own note, Move to trash last', () => {
    expect(noteActions(base)).toEqual(['color', 'category', 'remind', 'move', 'share', 'copy', 'pin', 'archive', 'trash'])
    expect(editorMoreActions(base)).toEqual(['category', 'remind', 'move', 'share', 'copy', 'pin', 'archive', 'trash'])
  })
  it('keeps the trash to Restore and Delete forever, and nothing for a viewer', () => {
    expect(noteActions({ ...base, trashed: true })).toEqual(['restore', 'deleteForever'])
    expect(noteActions({ ...base, trashed: true, readOnly: true })).toEqual([])
  })
  it('hides what a viewer, Protected and the demo cannot do', () => {
    expect(noteActions({ ...base, readOnly: true })).toEqual(['share', 'copy', 'pin', 'archive'])
    expect(noteActions({ ...base, inProtected: true })).not.toContain('share')
    expect(noteActions({ ...base, inProtected: true })).not.toContain('remind')
    expect(noteActions({ ...base, demo: true })).not.toContain('share')
    expect(noteActions({ ...base, canMove: false })).not.toContain('move')
  })
  it('puts Version history in the editor menu only, after Archive, for a viewer too, never in the trash', () => {
    expect(editorMoreActions({ ...base, history: true })).toEqual(['category', 'remind', 'move', 'share', 'copy', 'pin', 'archive', 'history', 'trash'])
    expect(editorMoreActions({ ...base, readOnly: true, history: true })).toEqual(['share', 'copy', 'pin', 'archive', 'history'])
    expect(editorMoreActions({ ...base, trashed: true, history: true })).toEqual(['restore', 'deleteForever'])
    expect(noteActions({ ...base, history: true })).not.toContain('history')
    expect(editorMoreActions(base)).not.toContain('history')
  })
})

describe('Copy link to note', () => {
  it('comes right after Make a copy for a saved note, viewers and Protected too, never in the trash', () => {
    expect(noteActions({ ...base, link: true })).toEqual(['color', 'category', 'remind', 'move', 'share', 'copy', 'copyLink', 'pin', 'archive', 'trash'])
    expect(noteActions({ ...base, link: true, readOnly: true })).toEqual(['share', 'copy', 'copyLink', 'pin', 'archive'])
    expect(noteActions({ ...base, link: true, inProtected: true })).toContain('copyLink')
    expect(editorMoreActions({ ...base, link: true })).toContain('copyLink')
    expect(noteActions({ ...base, link: true, trashed: true })).toEqual(['restore', 'deleteForever'])
    expect(noteActions(base)).not.toContain('copyLink')
  })
})

describe('Find in note', () => {
  it('comes first in the editor menu when asked for, for a viewer too, never in the trash or on cards', () => {
    expect(editorMoreActions({ ...base, find: true })[0]).toBe('find')
    expect(editorMoreActions({ ...base, readOnly: true, find: true })).toEqual(['find', 'share', 'copy', 'pin', 'archive'])
    expect(editorMoreActions({ ...base, trashed: true, find: true })).toEqual(['restore', 'deleteForever'])
    expect(noteActions({ ...base, find: true })).not.toContain('find')
    expect(editorMoreActions(base)).not.toContain('find')
  })
})
