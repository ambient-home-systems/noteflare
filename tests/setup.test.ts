import { beforeEach, describe, expect, it } from 'vitest'
import { clearSettingsCache, isUnset, resolveAccess, type SettingsStore } from '../worker/setup'

// The in-app Access setup (runSetup) was removed with built-in sign-in (docs/LOGIN-PLAN.md, phase 5).
// Values it saved in D1 are still read, so a deployment set up that way keeps running behind Access.

function memoryStore(initial: Record<string, string> = {}): SettingsStore & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial))
  return {
    data,
    async get(keys) {
      return Object.fromEntries(keys.filter((k) => data.has(k)).map((k) => [k, data.get(k)!]))
    },
    async set(values) {
      for (const [k, v] of Object.entries(values)) data.set(k, v)
    },
    async delete(key) {
      data.delete(key)
    },
  }
}

beforeEach(() => clearSettingsCache())

describe('resolveAccess', () => {
  const base = { ACCESS_TEAM_DOMAIN: 'todo', ACCESS_AUD: 'todo', ALLOWED_EMAILS: '' }

  it('prefers values set in wrangler.jsonc', async () => {
    const env = { ACCESS_TEAM_DOMAIN: 'https://a.cloudflareaccess.com', ACCESS_AUD: 'aud', ALLOWED_EMAILS: 'me@x.com' }
    const store = memoryStore({ access_team_domain: 'https://b.cloudflareaccess.com', access_aud: 'other' })
    expect(await resolveAccess(env, store)).toMatchObject(env)
  })

  it('uses the saved setup when the variables are placeholders', async () => {
    const store = memoryStore({ access_team_domain: 'https://t.cloudflareaccess.com', access_aud: 'aud', allowed_emails: 'me@x.com' })
    expect(await resolveAccess(base, store)).toMatchObject({ ACCESS_TEAM_DOMAIN: 'https://t.cloudflareaccess.com', ACCESS_AUD: 'aud', ALLOWED_EMAILS: 'me@x.com' })
  })

  it('keeps ALLOWED_EMAILS from wrangler.jsonc over the saved ones', async () => {
    const store = memoryStore({ access_team_domain: 'https://t.cloudflareaccess.com', access_aud: 'aud', allowed_emails: 'me@x.com' })
    expect((await resolveAccess({ ...base, ALLOWED_EMAILS: 'boss@x.com' }, store)).ALLOWED_EMAILS).toBe('boss@x.com')
  })

  it('with no Access, takes the administrators from D1 when wrangler.jsonc names none; wrangler.jsonc wins when it does', async () => {
    const store = memoryStore({ allowed_emails: 'me@x.com' })
    expect(await resolveAccess(base, store)).toMatchObject({ ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', ALLOWED_EMAILS: 'me@x.com' })
    clearSettingsCache()
    expect((await resolveAccess({ ...base, ALLOWED_EMAILS: 'boss@x.com' }, store)).ALLOWED_EMAILS).toBe('boss@x.com')
  })

  it('with Access variables set, reads nothing from D1, as before', async () => {
    const env = { ...base, ACCESS_TEAM_DOMAIN: 'https://t.cloudflareaccess.com', ACCESS_AUD: 'aud' }
    expect((await resolveAccess(env, memoryStore({ allowed_emails: 'me@x.com' }))).ALLOWED_EMAILS).toBe('')
  })

  it('reports nothing set up as empty values, never "todo"', async () => {
    expect(await resolveAccess({ ...base, ALLOWED_EMAILS: 'todo' }, memoryStore())).toMatchObject({ ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', ALLOWED_EMAILS: '' })
  })

  it('treats empty and todo as unset', () => {
    expect([isUnset(''), isUnset(' TODO '), isUnset(undefined), isUnset('https://t.cloudflareaccess.com')]).toEqual([true, true, true, false])
  })
})
