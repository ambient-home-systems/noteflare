#!/usr/bin/env node
/**
 * Built-in sign-in smoke test (docs/LOGIN-PLAN.md): bring up a fresh deployment and join a second
 * person, without Cloudflare Access, then sign in with a passkey and with the passphrase. In Chromium,
 * with its virtual authenticator (PRF on).
 *
 *   node scripts/signin-smoke.mjs --persist-to <dir> [--url http://localhost:8787] [--admin you@example.com]
 *
 * Needs a Worker in built-in mode with an empty database and only ALLOWED_EMAILS set, for example:
 *
 *   bunx wrangler d1 migrations apply DB --local --persist-to .smoke
 *   bunx wrangler dev --port 8787 --local-upstream localhost:8787 --persist-to .smoke \
 *     --var AUTH_MODE:builtin --var ACCESS_TEAM_DOMAIN: --var ACCESS_AUD: --var ALLOWED_EMAILS:you@example.com
 *
 * The setup code is read from that database (--persist-to), as an administrator would read it from D1.
 * Steps, each a fresh browser state where it says so:
 *  1. The first administrator: the setup code, a passphrase, the recovery code saved: the board.
 *  2. They add a passkey (Settings → Security → Passkeys) and a second person (Settings → People),
 *     which gives a link.
 *  3. The second person, in a fresh browser, opens the link and chooses a passphrase: the board.
 *  4. The administrator's browser, wiped to nothing but its authenticator: one touch, the board.
 *  5. The second person signs out, then signs in with the passphrase alone (a trusted browser): the board.
 * No request body may contain a passphrase or a PRF output. Exits 1 on any failure.
 */
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright')

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 ? process.argv[i + 1] : fallback
}
const BASE = arg('url', 'http://localhost:8787')
const PERSIST = arg('persist-to')
const ADMIN = arg('admin', 'you@example.com')
const FAMILY = 'family@example.com'
const ADMIN_PASS = 'correct horse battery staple administrator'
const FAMILY_PASS = 'a different and equally long family passphrase'
if (!PERSIST) {
  console.error('Pass --persist-to <dir>: the local database the Worker runs on, to read the setup code from.')
  process.exit(2)
}

function setupCode() {
  const out = execFileSync('bunx', ['wrangler', 'd1', 'execute', 'DB', '--local', '--persist-to', PERSIST, '--json', '--command', "SELECT value FROM settings WHERE key = 'setup_code'"], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  const value = JSON.parse(out)[0]?.results?.[0]?.value
  if (!value) throw new Error('No setup code in the database yet: is the Worker in built-in mode, and was the app opened once?')
  return value
}

const step = (s) => console.log(`✓ ${s}`)
const bodies = []
async function context(browser, { authenticator = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  const page = await ctx.newPage()
  page.on('request', (r) => {
    if (r.url().includes('/api/') && r.postData()) bodies.push(`${r.url().replace(/^.*\/api/, '')} ${r.postData()}`)
  })
  if (authenticator) {
    const cdp = await ctx.newCDPSession(page)
    await cdp.send('WebAuthn.enable')
    await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, hasPrf: true },
    })
  }
  return { ctx, page }
}
const onBoard = (page) => page.getByRole('button', { name: 'Account' }).waitFor({ timeout: 60_000 })
async function newPassphrase(page, pass) {
  await page.getByLabel('Passphrase', { exact: true }).fill(pass)
  await page.getByLabel(/repeat|confirm/i).first().fill(pass)
  await page.getByRole('button', { name: 'Set passphrase' }).click()
  await page.getByRole('checkbox').check({ timeout: 60_000 })
  await page.getByRole('button', { name: 'Open NoteFlare' }).click()
  await onBoard(page)
}
async function openSettings(page, tab) {
  await page.getByRole('button', { name: 'Account' }).click()
  await page.getByRole('menuitem', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: tab }).click()
}

const browser = await chromium.launch()
let failed = false
try {
  // 1. The first administrator.
  const admin = await context(browser, { authenticator: true })
  await admin.page.goto(BASE)
  await admin.page.getByRole('heading', { name: 'Set up NoteFlare' }).waitFor({ timeout: 30_000 })
  await admin.page.getByLabel('Your email').fill(ADMIN)
  await admin.page.getByLabel('Setup code').fill(setupCode())
  await admin.page.getByRole('button', { name: 'Continue' }).click()
  await newPassphrase(admin.page, ADMIN_PASS)
  step('first administrator: setup code and passphrase, on the board')

  // 2. A passkey, and a second person.
  await openSettings(admin.page, 'Security')
  await admin.page.getByRole('button', { name: /Passkeys/ }).click()
  await admin.page.getByLabel('Your passphrase').fill(ADMIN_PASS)
  await admin.page.getByRole('button', { name: 'Add a passkey' }).click()
  await admin.page.getByText('Passkey added').waitFor({ timeout: 60_000 })
  await admin.page.keyboard.press('Escape')
  step('passkey added')
  await admin.page.getByRole('tab', { name: 'People' }).click()
  await admin.page.getByLabel('Add someone').fill(FAMILY)
  await admin.page.getByRole('button', { name: 'Add', exact: true }).click()
  const link = (await admin.page.locator('code', { hasText: '/join#' }).innerText({ timeout: 30_000 })).trim()
  step(`second person added: a link to join (${link.replace(/#.*/, '#…')})`)

  // 3. The second person joins, in a fresh browser.
  const family = await context(browser)
  await family.page.goto(link)
  await family.page.getByRole('heading', { name: 'Join NoteFlare' }).waitFor({ timeout: 30_000 })
  if (family.page.url().includes('#')) throw new Error('the link token stayed in the address bar')
  await newPassphrase(family.page, FAMILY_PASS)
  const who = await family.page.evaluate(async () => (await (await fetch('/api/me')).json()).email)
  if (who !== FAMILY) throw new Error(`joined as ${who}`)
  step('second person joined with the link, on the board')

  // 4. The administrator's browser, wiped to nothing but its authenticator: one touch.
  await admin.page.goto(`${BASE}/__download/wipe`)
  await admin.page.evaluate(async () => {
    localStorage.clear()
    sessionStorage.clear()
    for (const d of await indexedDB.databases()) await new Promise((r) => { const q = indexedDB.deleteDatabase(d.name); q.onsuccess = q.onerror = q.onblocked = r })
    for (const k of await caches.keys()) await caches.delete(k)
    for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister()
  })
  await admin.ctx.clearCookies()
  await admin.page.goto(BASE)
  await admin.page.getByRole('button', { name: 'Sign in with a passkey' }).click()
  await onBoard(admin.page)
  step('administrator, fresh browser state: one passkey touch, on the board')

  // 5. The second person signs out, then the passphrase alone (this browser is trusted).
  await family.page.getByRole('button', { name: 'Account' }).click()
  await family.page.getByRole('menuitem', { name: 'Sign out' }).click()
  const confirm = family.page.getByRole('button', { name: 'Sign out' })
  if (await confirm.isVisible({ timeout: 2000 }).catch(() => false)) await confirm.click()
  await family.page.getByRole('heading', { name: 'Sign in' }).waitFor({ timeout: 30_000 })
  await family.page.getByLabel('Email').fill(FAMILY)
  await family.page.getByLabel('Passphrase', { exact: true }).fill(FAMILY_PASS)
  await family.page.getByRole('button', { name: 'Sign in and unlock' }).click()
  await onBoard(family.page)
  step('second person: signed out, then the passphrase alone, on the board')

  const leaks = bodies.filter((b) => b.includes(ADMIN_PASS) || b.includes(FAMILY_PASS) || (/^\/(passkeys|auth\/passkey\/verify) /.test(b) && /"prf"|"results"/.test(b)))
  if (leaks.length) throw new Error(`a request carried a passphrase or PRF output: ${leaks.map((b) => b.split(' ')[0]).join(', ')}`)
  step(`${bodies.length} request bodies checked: no passphrase, no PRF output`)
} catch (e) {
  failed = true
  console.error(`✗ ${e instanceof Error ? e.message : e}`)
} finally {
  await browser.close()
}
process.exit(failed ? 1 : 0)
