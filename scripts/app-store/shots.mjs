#!/usr/bin/env node
/**
 * Screenshots for the Mac App Store listing (docs/app-store.md, step 7): 2880 x 1800 PNGs of the demo board, German and
 * English, from a running production build.
 *
 *   npm run shots:server -- prod --port 3111
 *   BASE_URL=http://localhost:3111 node scripts/app-store/shots.mjs <output folder>
 */
import { chromium } from 'playwright'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

const base = process.env.BASE_URL ?? 'http://localhost:3000'
const out = process.argv[2]
if (!out) throw new Error('usage: node scripts/app-store/shots.mjs <output folder>')

const SHOTS = [
  { name: '1-board', ready: '[data-task-id]' },
  { name: '2-plan', goto: '/all', seed: '&backlog=1', ready: '[data-not-planned-id]' },
  { name: '3-close-the-day', ready: '[data-testid="day-close-timebox"]', prepare: page => page.getByTestId('day-close-cta').click() },
  { name: '4-statistics', goto: '/statistics', ready: 'main h1, main h2' },
]

async function capture(browser, lang, shot) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: lang === 'de' ? 'de-DE' : 'en-US', colorScheme: 'light', reducedMotion: 'reduce' })
  const page = await context.newPage()
  await page.goto(`${base}/tasks?seed=demo${shot.seed ?? ''}&lang=${lang}`)
  await page.waitForSelector('[data-task-id]')
  // The seed rewrites localStorage and reloads the page: let that settle before navigating on
  await page.waitForTimeout(2500)
  if (shot.goto) await page.goto(`${base}${shot.goto}?lang=${lang}`)
  if (shot.prepare) await shot.prepare(page)
  await page.waitForSelector(shot.ready)
  await page.waitForTimeout(1200)
  const dir = join(out, lang)
  mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: join(dir, `${shot.name}.png`) })
  await context.close()
}

const browser = await chromium.launch()
await Promise.all(['de', 'en'].flatMap(lang => SHOTS.map(shot => capture(browser, lang, shot))))
await browser.close()
console.log(`Written to ${out}`)
