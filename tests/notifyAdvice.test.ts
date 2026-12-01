import { describe, expect, it } from 'vitest'
import { notifyAdvice } from '../src/lib/notifyAdvice'

const base = { serverPush: true, browserPush: true, ios: false, standalone: false } as const

describe('notifyAdvice (M-13)', () => {
  it('iPhone in Safari, no Notification API: add to the Home Screen first, not "only while open"', () => {
    expect(notifyAdvice({ ...base, permission: 'unsupported', ios: true })).toMatchObject({ state: 'install', whileOpen: false })
  })
  it('installed on iOS without notifications (before 16.4): only while open', () => {
    expect(notifyAdvice({ ...base, permission: 'unsupported', ios: true, standalone: true })).toMatchObject({ state: 'whileOpen', whileOpen: true })
  })
  it('other browsers without notifications: only while open', () => {
    expect(notifyAdvice({ ...base, permission: 'unsupported' })).toMatchObject({ state: 'whileOpen', whileOpen: true })
  })
  it('blocked: the Settings app in an installed iOS app, the browser’s site settings elsewhere', () => {
    expect(notifyAdvice({ ...base, permission: 'denied', ios: true, standalone: true })).toMatchObject({ state: 'blocked', blockedIn: 'iosSettings' })
    expect(notifyAdvice({ ...base, permission: 'denied', ios: true })).toMatchObject({ blockedIn: 'browser' })
    expect(notifyAdvice({ ...base, permission: 'denied', standalone: true })).toMatchObject({ blockedIn: 'browser' })
  })
  it('keeps the earlier states', () => {
    expect(notifyAdvice({ ...base, permission: 'default' })).toMatchObject({ state: 'ask', whileOpen: false })
    expect(notifyAdvice({ ...base, permission: 'default', serverPush: false })).toMatchObject({ state: 'ask', whileOpen: true })
    expect(notifyAdvice({ ...base, permission: 'granted', serverPush: null })).toMatchObject({ state: 'on' })
    expect(notifyAdvice({ ...base, permission: 'granted', browserPush: false })).toMatchObject({ state: 'whileOpen' })
    expect(notifyAdvice({ ...base, permission: 'denied', browserPush: false })).toMatchObject({ state: 'blocked', whileOpen: true })
  })
})
