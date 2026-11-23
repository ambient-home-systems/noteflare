import { describe, expect, it } from 'vitest'
import { parseLaunchURL } from '../src/lib/launch'

describe('parseLaunchURL', () => {
  it('reads the New note shortcut', () => {
    expect(parseLaunchURL('/?new')).toEqual({ kind: 'new' })
  })
  it('turns shared text into a note', () => {
    expect(parseLaunchURL('/?share_title=Idea&share_text=Buy%20more%20coffee')).toEqual({ kind: 'share', title: 'Idea', text: 'Buy more coffee' })
    // A link inside longer text, with no link shared on its own: still a note.
    expect(parseLaunchURL('/?share_text=See%20https%3A%2F%2Fx.com%2Fa%20for%20the%20recipe')).toEqual({
      kind: 'share',
      title: '',
      text: 'See https://x.com/a for the recipe',
    })
  })
  it('turns a shared link into a bookmark, keeping other shared text as its note', () => {
    expect(parseLaunchURL('/?share_title=Read%20later&share_text=Good%20post&share_url=https%3A%2F%2Fx.com%2Fa')).toEqual({
      kind: 'bookmark',
      url: 'https://x.com/a',
      title: 'Read later',
      note: 'Good post',
      popup: false,
    })
    expect(parseLaunchURL('/?share_text=See%20https%3A%2F%2Fx.com%2Fa&share_url=https%3A%2F%2Fx.com%2Fa')).toMatchObject({ kind: 'bookmark', url: 'https://x.com/a', note: 'See' })
    expect(parseLaunchURL('/?share_url=https%3A%2F%2Fx.com')).toEqual({ kind: 'bookmark', url: 'https://x.com', title: '', note: '', popup: false })
    // Some apps share the link as the text.
    expect(parseLaunchURL('/?share_title=Post&share_text=https%3A%2F%2Fx.com%2Fb')).toMatchObject({ kind: 'bookmark', url: 'https://x.com/b', note: '' })
  })
  it('reads the bookmarklet', () => {
    expect(parseLaunchURL('/?bookmark=https%3A%2F%2Fx.com%2Fa%3Fq%3D1&title=A%20page&popup=1')).toEqual({
      kind: 'bookmark',
      url: 'https://x.com/a?q=1',
      title: 'A page',
      note: '',
      popup: true,
    })
  })
  it('ignores ordinary visits and empty shares', () => {
    expect(parseLaunchURL('/')).toBeNull()
    expect(parseLaunchURL('/?share_title=%20&share_text=')).toBeNull()
    expect(parseLaunchURL('/?utm_source=x')).toBeNull()
  })
  it('opens a blank bookmark from the home-screen shortcut', () => {
    expect(parseLaunchURL('/?bookmark')).toEqual({ kind: 'bookmark', url: '', title: '', note: '', popup: false })
    expect(parseLaunchURL('/?bookmark=')).toMatchObject({ kind: 'bookmark', url: '' })
  })
  it('caps very long shared titles', () => {
    const r = parseLaunchURL('/?share_title=' + 'a'.repeat(1000))
    expect(r && r.kind === 'share' && r.title.length).toBe(300)
  })
})
