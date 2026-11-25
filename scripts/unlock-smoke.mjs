#!/usr/bin/env node
/**
 * Unlock smoke test (STAB-01): unlock NoteFlare many times in fresh browser contexts, with motion
 * on, and count renderer crashes. Chromium's tab used to crash about half a second after Unlock.
 *
 *   node scripts/unlock-smoke.mjs [--url http://localhost:8787] [--runs 20] [--pass "…"] [--seed]
 *
 * Needs a running Worker (`wrangler dev`, see docs/DEVELOPMENT.md) and Playwright with Chromium
 * (`require('playwright')`). The first run sets the passphrase if the account has none yet; with
 * --seed it also imports examples/sample-notes so the board has cards to reveal. Each viewport
 * (1280×800 and 390×844 with touch) gets --runs fresh contexts. Exits 1 if any tab crashed.
 */
import { createRequire } from 'node:module'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright')

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 ? process.argv[i + 1] : fallback
}
const BASE = arg('url', 'http://localhost:8787')
const RUNS = Number(arg('runs', '20'))
const PASS = arg('pass', 'correct horse battery staple smoke')
const SEED = process.argv.includes('--seed')
const VIEWPORTS = [
  { name: '1280×800', viewport: { width: 1280, height: 800 } },
  { name: '390×844 touch', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
]

async function setUpIfNeeded(browser) {
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  await page.goto(BASE)
  const setup = page.getByRole('button', { name: 'Set passphrase' })
  const unlock = page.getByRole('button', { name: 'Unlock', exact: true })
  await Promise.race([setup.waitFor().catch(() => {}), unlock.waitFor().catch(() => {})])
  if (await setup.isVisible()) {
    await page.getByLabel('Passphrase', { exact: true }).fill(PASS)
    await page.getByLabel(/repeat|confirm/i).first().fill(PASS)
    await setup.click()
    await page.getByRole('checkbox').check({ timeout: 60_000 })
    await page.getByRole('button', { name: 'Open NoteFlare' }).click()
    await page.waitForSelector('main', { timeout: 30_000 })
    if (SEED) await seed(page)
  }
  await ctx.close()
}

/** Import examples/sample-notes through the API the app uses would need the key; instead, drop the files on the board. */
async function seed(page) {
  const root = new URL('../examples/sample-notes/', import.meta.url).pathname
  const files = []
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name)
      if (statSync(p).isDirectory()) walk(p)
      else if (name.endsWith('.md')) files.push({ name: relative(root, p), text: readFileSync(p, 'utf8') })
    }
  }
  walk(root)
  // The board accepts dropped Markdown files (ImportDropzone).
  await page.evaluate(async (files) => {
    const dt = new DataTransfer()
    for (const f of files) dt.items.add(new File([f.text], f.name.split('/').pop(), { type: 'text/markdown' }))
    const target = document.querySelector('main') ?? document.body
    for (const type of ['dragenter', 'dragover', 'drop']) target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }))
  }, files)
  await page.waitForTimeout(3000)
}

async function unlockOnce(browser, vp) {
  // No reducedMotion: the crash only happened with the reveal animation running.
  const ctx = await browser.newContext({ viewport: vp.viewport, hasTouch: vp.hasTouch, isMobile: vp.isMobile })
  // Present a capable device (8 cores, 8 GB), so the reveal runs even on a small CI machine, where
  // lowEndDevice() would otherwise skip it and the test would prove nothing.
  await ctx.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'hardwareConcurrency', { get: () => 8 })
    Object.defineProperty(Navigator.prototype, 'deviceMemory', { get: () => 8 })
  })
  const page = await ctx.newPage()
  let crashed = false
  let revealed = false
  page.on('crash', () => (crashed = true))
  try {
    await page.goto(BASE)
    await page.getByLabel('Passphrase', { exact: true }).fill(PASS, { timeout: 30_000 })
    await page.getByRole('button', { name: 'Unlock', exact: true }).click()
    await page.waitForSelector('main', { timeout: 30_000 })
    revealed = await page.waitForSelector('.reveal-cipher', { timeout: 3000 }).then(() => true, () => false)
    // The crash came ~0.5 s after Unlock; the reveal runs for under 2.5 s.
    await page.waitForTimeout(3000)
    if (!crashed) await page.evaluate(() => document.title)
  } catch (err) {
    if (!crashed) console.warn(`  ${vp.name}: ${err.message.split('\n')[0]}`)
  } finally {
    await ctx.close().catch(() => {})
  }
  return { crashed, revealed }
}

const browser = await chromium.launch()
await setUpIfNeeded(browser)
let total = 0
for (const vp of VIEWPORTS) {
  let crashes = 0
  let reveals = 0
  for (let i = 0; i < RUNS; i++) {
    const r = await unlockOnce(browser, vp)
    if (r.crashed) crashes++
    if (r.revealed) reveals++
  }
  console.log(`${vp.name}: ${crashes} crash(es) in ${RUNS} unlocks (the reveal ran in ${reveals})`)
  total += crashes
}
await browser.close()
process.exit(total ? 1 : 0)
