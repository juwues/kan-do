/**
 * The e-ink display mode (DESIGN.md "E-ink mode", utils/eink.ts): `?eink=1` turns it on and keeps it on this device,
 * `?eink=0` turns it off, the settings switch flips it. On, motion is off even where the OS asks for none to be reduced
 * (a transition lasts 0 s, a scripted animation sees "reduced") and the greys step up. Off, nothing of it is there.
 */
import { test, expect } from './helpers/test'
import { seedLocalBoard } from './helpers/seed'
import { openSettings } from './helpers/appNav'
import { showColumnPage } from './helpers/dnd'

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
  await expect(page.locator('.task').first()).toBeVisible()
  // The sheet's scripted fades (`TaskMorphShell`, `fill: both`) are cancelled by `settle()` as soon as they end, so sampling
  // `getAnimations()` after the open is a race (#1289): record the `animate()` calls on the panel, its content and its scrim
  // from before the click instead (any other component's animation is not the sheet's slide)
  await page.evaluate(() => {
    const calls: { duration: number, transform: boolean }[] = []
    ;(window as unknown as { __animateCalls: typeof calls }).__animateCalls = calls
    const animate = Element.prototype.animate
    Element.prototype.animate = function (keyframes: Keyframe[], options?: number | KeyframeAnimationOptions) {
      const animation = animate.call(this, keyframes, options)
      if (this.matches('.task-morph-panel, .task-morph-panel *, [class*="overlay-scrim"]')) {
        calls.push({
          duration: Number(animation.effect?.getTiming().duration),
          transform: (animation.effect as KeyframeEffect).getKeyframes().some(k => 'transform' in k),
        })
      }
      return animation
    }
  })
  await page.locator('.task-wrapper').first().click()
  await expect(page).toHaveURL(/\/tasks\/[^/]+$/)
  const sheet = page.getByRole('dialog').first()
  await expect(sheet).toBeVisible()
  const calls = () => page.evaluate(() => (window as unknown as { __animateCalls: { duration: number, transform: boolean }[] }).__animateCalls)
  // No slide: the open plays the reduced-motion fade only (scrim and panel, opacity, `SHEET_MOTION.reducedMs` = 1 ms), never
  // the 340 ms grow with its transform
  await expect.poll(async () => (await calls()).length).toBeGreaterThan(0)
  const played = await calls()
  expect(played.every(c => c.duration <= 1)).toBe(true)
  expect(played.some(c => c.transform)).toBe(false)
  // The CSS side: the override of eink.css leaves a hundredth of a millisecond, also on `task-detail-fade-in` (it has a translateY)
  const css = await page.evaluate(() => document.getAnimations()
    .filter(a => (a instanceof CSSAnimation || a instanceof CSSTransition) && a.effect?.getComputedTiming().iterations !== Infinity)
    .map(a => a.effect?.getComputedTiming().duration as number))
  expect(css.every(d => d <= 0.01)).toBe(true)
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

// Type against its control (#1339): the pill is shorter and its label larger, a card title larger and heavier; the default mode is as before.
// The Boox in landscape is 881 px wide; the sizes are what the panel's thin strokes need next to the Mac build's proportions.
test.describe('type proportions on the Boox landscape width', () => {
  test.use({ viewport: { width: 881, height: 639 } })

  const metrics = (page: import('@playwright/test').Page) => page.evaluate(() => {
    const read = (sel: string) => {
      const el = document.querySelector(sel) as HTMLElement
      const cs = getComputedStyle(el)
      return { size: parseFloat(cs.fontSize), weight: Number(cs.fontWeight), height: el.getBoundingClientRect().height }
    }
    return { label: read('.app-nav-place'), pill: read('.app-nav-pill'), title: read('.task-title-text'), topic: read('.task-topic') }
  })

  test('on: a 40 px pill with a 15 px / 500 label, 17 px / 500 titles over 15 px topics', async ({ page }) => {
    await page.goto('/tasks?eink=1')
    await expect(page.locator('.task').first()).toBeVisible()
    const m = await metrics(page)
    expect(m.pill.height).toBe(40)
    expect(m.label.size).toBe(15)
    expect(m.label.weight).toBe(500)
    expect(m.label.size / m.pill.height).toBeGreaterThanOrEqual(0.37)
    expect(m.title.size).toBe(17)
    expect(m.title.weight).toBe(500)
    expect(m.topic.size).toBe(15)
  })

  test('off: the default 36 px pill, 14 px / 500 label and 15 px / 400 title are untouched', async ({ page }) => {
    await page.goto('/tasks?eink=0')
    await expect(page.locator('.task').first()).toBeVisible()
    const m = await metrics(page)
    expect(m.pill.height).toBe(36)
    expect(m.label.size).toBe(14)
    expect(m.label.weight).toBe(500)
    expect(m.title.size).toBe(15)
    expect(m.title.weight).toBe(400)
    expect(m.topic.size).toBe(14)
  })

  test('on: a three-line title under a topic keeps room above the footer, as the default card does', async ({ page }) => {
    const room = async (eink: number) => {
      await page.goto(`/tasks?eink=${eink}`)
      await expect(page.locator('.task').first()).toBeVisible()
      return page.evaluate(() => {
        const card = [...document.querySelectorAll('.task')].find(c => c.querySelector('.task-topic') && c.querySelector('.task-footer'))!
        const title = card.querySelector('.task-title-text')!
        title.textContent = 'Angebot Terrassenbau Familie Hoffmann sorgfältig verschicken und nachfassen bitte'
        return card.querySelector('.task-footer')!.getBoundingClientRect().top - title.getBoundingClientRect().bottom
      })
    }
    expect(await room(0)).toBeGreaterThan(0)
    expect(await room(1)).toBeGreaterThan(0) // 17 px lines need the card's extra 10 px (-7.8 px without)
  })

  test('on: the new card\'s title field has the size and weight of the title it hands over to, in both layouts', async ({ page }) => {
    for (const width of [881, 661]) {
      await page.setViewportSize({ width, height: 880 })
      await page.goto('/tasks?eink=1')
      await expect(page.locator('.task').first()).toBeVisible()
      if (width < 768) await showColumnPage(page, 0) // the phone layout shows one column at a time
      await page.locator('#column-open').getByRole('button', { name: 'Aufgabe hinzufügen' }).click()
      const input = page.locator('.ncf__input')
      await expect(input).toBeVisible()
      const field = await input.evaluate(el => ({ size: getComputedStyle(el).fontSize, weight: getComputedStyle(el).fontWeight }))
      const title = await page.locator('.task-title-text').first().evaluate(el => ({ size: getComputedStyle(el).fontSize, weight: getComputedStyle(el).fontWeight }))
      expect(field, `${width} px`).toEqual(title)
    }
  })

  test('on, phone layout: the title stays the larger of title and topic', async ({ page }) => {
    await page.setViewportSize({ width: 661, height: 880 })
    await page.goto('/tasks?eink=1')
    await expect(page.locator('.task').first()).toBeVisible()
    const m = await metrics(page)
    expect(m.title.size).toBe(17)
    expect(m.topic.size).toBe(15)
    expect(m.label.size).toBe(17)
    expect(m.label.weight).toBe(500)
  })
})

// Line weight tells the height (#1268): a page sheet rests like a card (2 px grey), a phone drawer floats like a sheet (2 px ink)
const ring2px = /0px 0px 0px 2px$/ // a solid ring, no offset, no blur
const warmShadow = /22px -6px/ // the default page sheet's soft drop

test('a page sheet is the card\'s 2 px line, and the default theme keeps its warm shadow', async ({ page }) => {
  const sheet = () => page.locator('main .rounded-lg.bg-default').first().evaluate(el => getComputedStyle(el).boxShadow)
  await page.goto('/settings?eink=1')
  await expect(page.locator('main .rounded-lg.bg-default').first()).toBeVisible()
  const eink = await sheet()
  expect(eink).toMatch(ring2px)
  expect(eink).not.toMatch(warmShadow)
  await page.goto('/settings?eink=0')
  await expect(page.locator('main .rounded-lg.bg-default').first()).toBeVisible()
  expect(await sheet()).toMatch(warmShadow)
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('the task drawer has the sheet\'s 2 px ink line, and its default look is untouched', async ({ page }) => {
    const drawer = () => page.locator('[data-vaul-drawer]').first()
    const shadow = () => drawer().evaluate(el => getComputedStyle(el).boxShadow)
    await page.goto('/tasks?eink=1')
    await page.locator('.task[data-current]').click() // the Jetzt card is on the phone's first page
    await expect(drawer()).toBeVisible()
    const ink = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--shadow-sheet').trim())
    expect(ink).toMatch(/\b2px\b/)
    await expect.poll(shadow).toMatch(ring2px)
    await page.goto('/tasks?eink=0')
    await page.locator('.task[data-current]').click() // the Jetzt card is on the phone's first page
    await expect(drawer()).toBeVisible()
    await expect.poll(shadow).toMatch(/\b1px\b/) // Nuxt UI's `ring ring-default`
  })
})
