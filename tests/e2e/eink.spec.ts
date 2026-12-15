/**
 * The e-ink display mode (DESIGN.md "E-ink mode", utils/eink.ts): `?eink=1` turns it on and keeps it on this device,
 * `?eink=0` turns it off, the settings switch flips it. On, motion is off even where the OS asks for none to be reduced
 * (a transition lasts 0 s, a scripted animation sees "reduced") and the greys step up. Off, nothing of it is there.
 */
import { test, expect } from './helpers/test'
import { seedLocalBoard } from './helpers/seed'
import { openSettings } from './helpers/appNav'

// The OS asks for no reduction: only the mode may switch motion off
test.use({ reducedMotion: 'no-preference' })

test.beforeEach(async ({ context }) => {
  await seedLocalBoard(context)
})

const isOn = (page: import('@playwright/test').Page) => page.evaluate(() => document.documentElement.hasAttribute('data-eink'))
const stored = (page: import('@playwright/test').Page) => page.evaluate(() => localStorage.getItem('kando-eink'))

test('is off by default and leaves the motion and the tokens alone', async ({ page }) => {
  await page.goto('/tasks')
  await expect(page.locator('.task').first()).toBeVisible()
  expect(await isOn(page)).toBe(false)
  expect(await stored(page)).toBeNull()
  const card = await page.locator('.task').first().evaluate(el => getComputedStyle(el).transitionDuration)
  expect(card).not.toMatch(/^0s(, 0s)*$/)
  expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(false)
})

test('?eink=1 turns motion off and the ink up, and survives a reload without the query', async ({ page }) => {
  await page.goto('/tasks?eink=1')
  await expect(page.locator('.task').first()).toBeVisible()
  expect(await isOn(page)).toBe(true)
  expect(await stored(page)).toBe('1')
  // Motion: every transition 0 s, a scripted animation sees reduced motion
  const durations = await page.locator('.task').first().evaluate(el => getComputedStyle(el).transitionDuration)
  expect(durations).toMatch(/^0s(, 0s)*$/)
  expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true)
  expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: no-preference)').matches)).toBe(false)
  // Contrast: the muted text is darker than the default, the shadow a line
  const tokens = await page.evaluate(() => {
    const s = getComputedStyle(document.documentElement)
    return { dimmed: s.getPropertyValue('--ui-text-dimmed').trim(), neutral600: s.getPropertyValue('--ui-color-neutral-600').trim(), card: s.getPropertyValue('--shadow-card').trim() }
  })
  expect(tokens.dimmed).toBe(tokens.neutral600)
  expect(tokens.card).toMatch(/^0px 0px 0px 2px|^0 0 0 2px/) // a task card is a 2 px line, not a shadow

  await page.goto('/tasks')
  await expect(page.locator('.task').first()).toBeVisible()
  expect(await isOn(page)).toBe(true)
})

test('?eink=0 switches it off again', async ({ page }) => {
  await page.goto('/tasks?eink=1')
  await expect(page.locator('.task').first()).toBeVisible()
  await expect.poll(() => isOn(page)).toBe(true)
  await page.goto('/tasks?eink=0')
  await expect(page.locator('.task').first()).toBeVisible()
  await expect.poll(() => isOn(page)).toBe(false)
  await expect.poll(() => stored(page)).toBe('0')
})

test('opens the task sheet in place, with no slide', async ({ page }) => {
  await page.goto('/tasks?eink=1')
  await page.locator('.task-wrapper').first().click()
  await expect(page).toHaveURL(/\/tasks\/[^/]+$/)
  const sheet = page.getByRole('dialog').first()
  await expect(sheet).toBeVisible()
  // No slide: no transform on the sheet, and every finite animation that is left is an instant one. They are sampled while the
  // sheet opens, before `settle()` cancels the scripted ones (`fill: both`), so the sample is a race by design (#1289): the CSS
  // override of eink.css gives 0.01 ms (it also cuts the translateY of `task-detail-fade-in`), the sheet's own scripted
  // reduced fade (`SHEET_MOTION.reducedMs`, opacity only) 1 ms. The grow it replaces runs 340 ms.
  const running = await page.evaluate(() => document.getAnimations()
    .filter(a => a.effect?.getComputedTiming().iterations !== Infinity)
    .map(a => a.effect?.getComputedTiming().duration as number))
  expect(running.every(d => d <= 1)).toBe(true)
  expect(await sheet.evaluate(el => getComputedStyle(el).transform)).toBe('none')
})

test('the settings switch is offered while the mode is on and flips it on this device', async ({ page }) => {
  await page.goto('/tasks')
  await openSettings(page)
  await expect(page.getByTestId('eink-mode-switch')).toHaveCount(0) // a plain settings page is as it was

  await page.goto('/tasks?eink=1')
  await openSettings(page)
  const sw = page.getByTestId('eink-mode-switch')
  await expect(sw).toHaveAttribute('aria-checked', 'true')
  await sw.click()
  await expect(sw).toHaveAttribute('aria-checked', 'false')
  expect(await isOn(page)).toBe(false)
  expect(await stored(page)).toBe('0')
  await sw.click()
  expect(await isOn(page)).toBe(true)
  expect(await stored(page)).toBe('1')
})

test('a card is a firm 2 px line, the Jetzt card a 3 px ink line, the bar pill a 2 px ink line, and no text is under 13 px', async ({ page }) => {
  await page.goto('/tasks?eink=1')
  await expect(page.locator('.task').first()).toBeVisible()
  const ring = (sel: string) => page.locator(sel).first().evaluate(el => getComputedStyle(el).boxShadow)
  expect(await ring('.task:not([data-current])')).toMatch(/\b2px\b/)
  expect(await ring('.task[data-current]')).toMatch(/\b3px\b/)
  expect(await ring('.app-nav-pill')).toMatch(/\b2px\b/)
  const smallest = await page.evaluate(() => {
    let min = Infinity
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement
      if (!n.textContent?.trim() || !el || !el.getBoundingClientRect().width || el.closest('kbd')) continue
      min = Math.min(min, parseFloat(getComputedStyle(el).fontSize))
    }
    return min
  })
  expect(smallest).toBeGreaterThanOrEqual(13)
})
