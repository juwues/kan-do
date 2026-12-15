import { test, expect, type Page } from './helpers/test'
import { newDayTasks, seedLocalBoard, seedNewDayBoard, type SeedTask } from './helpers/seed'
import { openMore } from './helpers/appNav'
import { clearFilters, closeView, filterHidden, filterPillTexts, openView, pickLanes, pickStacking, pickTopic, viewPanel, viewTrigger } from './helpers/boardView'
import { pickUp, hover, dropSettled } from './helpers/dnd'

/**
 * #161, #1131: the board's view. The sliders icon beside ⋯ opens one panel: topic and priority chips filter Offen, Wartet
 * and Erledigt (several at once; within a property any, across properties all) and show one pill per property ("Thema:
 * Baustelle oder Büro", each with its ✕), then "n ausgeblendet". A card in Jetzt is never hidden. Gruppieren splits Offen
 * under quiet labels; a drag into another lane keeps
 * the task's values. Heute and Alle keep their own view; the link makes the other place take this one, with Rückgängig.
 * The filters are kept across a reload (they end with their day: unit tests). Drags use page.mouse
 * (docs/testing/e2e-dnd-patterns.md).
 */

const NOW = new Date().toISOString()
const task = (o: Partial<SeedTask> & Pick<SeedTask, 'id' | 'title' | 'status'>): SeedTask => ({
  priority: 1,
  timeSpentSeconds: 0,
  timeBoxSeconds: null,
  custom: {},
  createdAt: NOW,
  updatedAt: NOW,
  ...o,
})

const TASKS = [
  task({ id: 'run', title: 'Garten planen', status: 1, topic: 'Garten' }),
  task({ id: 'a1', title: 'Angebot Müller', status: 0, topic: 'Baustelle', priority: 3 }),
  task({ id: 'b1', title: 'Rechnung Büro', status: 0, topic: 'Büro' }),
  task({ id: 'a2', title: 'Aufmaß prüfen', status: 0, topic: 'Baustelle' }),
  task({ id: 'b2', title: 'Post sortieren', status: 0, topic: 'Büro', priority: 3 }),
  task({ id: 'n1', title: 'Ohne Thema', status: 0 }),
  task({ id: 'w1', title: 'Material bestellen', status: 2, topic: 'Baustelle' }),
  task({ id: 'w2', title: 'Steuerberater anrufen', status: 2, topic: 'Büro' }),
  task({ id: 'd1', title: 'Skizze fertig', status: 3, topic: 'Büro', completedAt: NOW }),
]

const card = (page: Page, id: string) => page.locator(`.task-wrapper[data-task-id="${id}"]`)
const list = (page: Page, column: 'open' | 'progress' | 'waiting' | 'done') => page.locator(`#column-${column}-list`)
const ids = (page: Page, column: 'open' | 'progress' | 'waiting' | 'done') =>
  list(page, column).locator(':scope > .task-wrapper').evaluateAll(els => els.map(el => el.getAttribute('data-task-id')))
const trigger = (page: Page) => viewTrigger(page)
const pillTexts = (page: Page) => filterPillTexts(page)
const hidden = (page: Page) => filterHidden(page)

async function gotoBoard(page: Page) {
  await page.goto('/tasks')
  await expect(card(page, 'a1')).toBeVisible()
}

test.describe('board view: filters (#161, #1131)', () => {
  test.beforeEach(async ({ context }) => {
    await seedLocalBoard(context, TASKS, {}, undefined, { once: true })
  })

  test('rest, chips with counts, several topics and a level filter, Jetzt stays, the pill ends it', async ({ page }) => {
    await gotoBoard(page)
    await expect(trigger(page)).toHaveAccessibleName('Ansicht')
    await expect(page.getByTestId('focus-bar')).toHaveCount(0)

    const panel = await openView(page)
    // Offen, Wartet and today's Erledigt count; Jetzt is left out ("Garten" has no chip)
    await expect(panel.getByTestId('view-topic-chip')).toHaveText(['Büro4', 'Baustelle3'])
    await panel.getByTestId('view-topic-chip').filter({ hasText: 'Baustelle' }).click()
    await expect(panel.getByTestId('view-topic-chip').filter({ hasText: 'Baustelle' })).toHaveAttribute('aria-pressed', 'true')
    await expect(pillTexts(page)).toHaveText(['Thema: Baustelle'])
    await expect(hidden(page)).toHaveText('5 ausgeblendet')
    // The columns follow while the panel is open
    expect(await ids(page, 'open')).toEqual(['a1', 'a2'])
    await panel.getByTestId('view-topic-chip').filter({ hasText: 'Büro' }).click()
    await panel.getByTestId('view-priority-chip').filter({ hasText: 'Hoch' }).click()
    await closeView(page)
    await expect(pillTexts(page)).toHaveText(['Thema: Baustelle oder Büro', 'Priorität: Hoch'])
    await expect(hidden(page)).toHaveText('6 ausgeblendet')
    await expect(trigger(page)).toHaveAccessibleName('Ansicht, angepasst')
    expect(await ids(page, 'open')).toEqual(['a1', 'b2'])
    expect(await ids(page, 'waiting')).toEqual([])
    // The Jetzt card is never hidden
    expect(await ids(page, 'progress')).toEqual(['run'])

    await clearFilters(page)
    expect((await ids(page, 'open')).length).toBe(5)
    expect(await ids(page, 'done')).toEqual(['d1'])
    await expect(trigger(page)).toHaveAccessibleName('Ansicht')
  })

  test('a reload keeps the filters; "Filter entfernen" in the panel ends them', async ({ page }) => {
    await gotoBoard(page)
    await pickTopic(page, 'Büro')
    await expect(pillTexts(page)).toHaveText(['Thema: Büro'])
    await expect(hidden(page)).toHaveText('4 ausgeblendet')

    await page.reload()
    await expect(pillTexts(page)).toHaveText(['Thema: Büro'])
    await expect(hidden(page)).toHaveText('4 ausgeblendet')
    expect(await ids(page, 'open')).toEqual(['b1', 'b2'])

    const panel = await openView(page)
    await panel.getByTestId('view-clear-filters').click()
    await expect(page.getByTestId('focus-bar')).toHaveCount(0)
    expect((await ids(page, 'open')).length).toBe(5)
  })

  test('keyboard: Enter on the trigger opens the panel, the chips are reachable, Esc closes it and keeps focus on the trigger', async ({ page }) => {
    await gotoBoard(page)
    await trigger(page).focus()
    await page.keyboard.press('Enter')
    await expect(viewPanel(page)).toBeVisible()
    await viewPanel(page).getByTestId('view-topic-chip').first().focus()
    await page.keyboard.press('Space')
    await expect(viewPanel(page).getByTestId('view-topic-chip').first()).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press('Escape')
    await expect(viewPanel(page)).toBeHidden()
    await expect(trigger(page)).toBeFocused()
  })

  test('a drop on a filtered column lands at the previewed slot; hidden cards keep their order behind it', async ({ page }) => {
    await gotoBoard(page)
    await pickTopic(page, 'Baustelle')
    await expect(pillTexts(page)).toHaveCount(1)

    await pickUp(page, card(page, 'a2'))
    await hover(page, card(page, 'a1'), { fromTop: 10 })
    await page.mouse.up()
    await dropSettled(page)
    expect(await ids(page, 'open')).toEqual(['a2', 'a1'])

    await clearFilters(page)
    expect(await ids(page, 'open')).toEqual(['a2', 'a1', 'b1', 'b2', 'n1'])
  })

  test('a Jetzt card pulled out to a hidden topic is hidden at once and counted', async ({ page }) => {
    await gotoBoard(page)
    await pickTopic(page, 'Baustelle')
    await expect(pillTexts(page)).toHaveText(['Thema: Baustelle'])
    await expect(hidden(page)).toHaveText('5 ausgeblendet')

    await pickUp(page, card(page, 'run'))
    await hover(page, card(page, 'a1'))
    await page.mouse.up()
    await dropSettled(page)

    await expect(card(page, 'run')).toHaveCount(0)
    await expect(pillTexts(page)).toHaveText(['Thema: Baustelle'])
    await expect(hidden(page)).toHaveText('6 ausgeblendet')
  })
})

test.describe('board view: lanes, stacking and the link (#1131)', () => {
  test.beforeEach(async ({ context }) => {
    await seedLocalBoard(context, TASKS, {}, undefined, { once: true })
  })

  const laneLabels = (page: Page) => list(page, 'open').getByTestId('board-lane-label')

  test('lanes split Offen under quiet labels; a drag into another lane keeps the topic and lands at the end of its lane', async ({ page }) => {
    await gotoBoard(page)
    await pickLanes(page, 'topic')
    await expect(laneLabels(page)).toHaveText(['Baustelle', 'Büro', 'Ohne Thema'])
    expect(await ids(page, 'open')).toEqual(['a1', 'a2', 'b1', 'b2', 'n1'])

    await pickUp(page, card(page, 'a1'))
    await hover(page, card(page, 'b2'), { fromTop: 10 })
    await page.mouse.up()
    await dropSettled(page)
    expect(await ids(page, 'open')).toEqual(['a2', 'a1', 'b1', 'b2', 'n1'])
    // Stacks stay inside their lane: stacking by topic makes one stack per lane
    await pickStacking(page, 'topic')
    await expect(laneLabels(page)).toHaveText(['Baustelle', 'Büro', 'Ohne Thema'])
    await expect(list(page, 'open').locator(':scope > .task-stack')).toHaveCount(2)
  })

  test('the first lane label rises under the title: Offen\'s first card starts level with the Jetzt card, a draft keeps it in the flow (#1266)', async ({ page }) => {
    const top = async (locator: ReturnType<Page['locator']>) => (await locator.boundingBox())!.y
    const level = async () => {
      // Within a pixel: the label's line box is a fraction (12 px x 1.3)
      await expect.poll(async () => Math.abs(await top(card(page, 'a1')) - await top(card(page, 'run')))).toBeLessThanOrEqual(1)
    }
    await gotoBoard(page)
    await level()
    await pickLanes(page, 'priority')
    await expect(laneLabels(page).first()).toBeVisible()
    await level()
    // The label sits in the room between the title and the card, clear of both
    const title = page.locator('.column[data-status="open"] h2')
    const titleBottom = (await title.boundingBox())!.y + (await title.boundingBox())!.height
    const label = (await laneLabels(page).first().boundingBox())!
    expect(label.y).toBeGreaterThanOrEqual(titleBottom)
    expect(label.y + label.height).toBeLessThanOrEqual(await top(card(page, 'a1')))

    // A draft at the start of the list: the label goes below it, overlapping nothing
    await page.getByTestId('add-task-header-button').click()
    const draft = page.locator('#column-open-list .add-task-slot-draft-wrap')
    await expect(draft).toBeVisible()
    await expect.poll(async () => {
      const d = (await draft.boundingBox())!
      return (await laneLabels(page).first().boundingBox())!.y >= d.y + d.height
    }).toBe(true)
    await page.keyboard.press('Escape')
    await expect(draft).toHaveCount(0)
    await level()

    // The phone layout: one column per page, the same heights (a fresh load: the draft above scrolled the column)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.reload()
    await expect(laneLabels(page).first()).toBeAttached()
    await level()
  })

  test('the undo slot of a lane\'s first card sits under that lane\'s label (#1157)', async ({ page }) => {
    await gotoBoard(page)
    await pickLanes(page, 'topic')
    const column = (): Promise<string[]> => list(page, 'open').locator(':scope > [data-testid="board-lane-label"], :scope > .task-gap, :scope > .task-wrapper').evaluateAll(items => items.map(item =>
      item.getAttribute('data-testid') === 'board-lane-label' ? `label:${item.textContent?.trim()}`
        : item.classList.contains('task-gap') ? `gap:${item.getAttribute('data-gap-id')}` : item.getAttribute('data-task-id')!))
    const remove = async (id: string) => {
      await card(page, id).locator('.task').click({ button: 'right' })
      await page.getByRole('menuitem', { name: /Löschen/ }).first().click()
    }
    // The first card of a later lane: the slot is under its own label, not at the end of the lane above
    await remove('b1')
    await expect.poll(column).toEqual(['label:Baustelle', 'a1', 'a2', 'label:Büro', 'gap:b1', 'b2', 'label:Ohne Thema', 'n1'])
    // The first card of the first lane: under the first label, not above it
    await remove('a1')
    await expect.poll(column).toEqual(['label:Baustelle', 'gap:a1', 'a2', 'label:Büro', 'gap:b1', 'b2', 'label:Ohne Thema', 'n1'])
  })

  test('Heute and Alle keep their own view; linking copies it without a toast, unlinking keeps it', async ({ page }) => {
    await gotoBoard(page)
    await pickLanes(page, 'topic')
    await page.goto('/all')
    await expect(laneLabels(page)).toHaveCount(0)
    const panel = await openView(page)
    await expect(panel.getByTestId('view-lanes')).toBeVisible()
    await expect(panel.getByRole('radiogroup', { name: 'Gruppieren' })).toBeVisible()
    await expect(panel).not.toContainText('Bahnen')
    await panel.getByTestId('view-link').click()
    // Alle linked from Alle: Heute takes Alle's plain view; the switch shows it, no toast (test round 3)
    await expect(panel.getByTestId('view-link')).toHaveAccessibleName('Heute und Alle verknüpft')
    await expect(page.locator('[data-slot="viewport"] > li')).toHaveCount(0)
    await closeView(page)
    await page.goto('/tasks')
    await expect(laneLabels(page)).toHaveCount(0)
    const linked = await openView(page)
    await expect(linked.getByTestId('view-link')).toBeChecked()
    await linked.getByTestId('view-link').click()
    await expect(linked.getByTestId('view-link')).not.toBeChecked()
    await closeView(page)
    await pickLanes(page, 'topic')

    // Linked from Heute: Alle takes the lanes; a change on Alle shows on Heute too
    const again = await openView(page)
    await again.getByTestId('view-link').click()
    await expect(again.getByTestId('view-link')).toBeChecked()
    await expect(again.getByTestId('view-link')).toHaveAccessibleName('Heute und Alle verknüpft')
    await closeView(page)
    await page.goto('/all')
    // "Für heute" on Alle lists the Jetzt card too: it gets the lane of its topic (D7)
    await expect(laneLabels(page)).toHaveText(['Baustelle', 'Büro', 'Garten', 'Ohne Thema'])
    await pickLanes(page, 'priority')
    await page.goto('/tasks')
    await expect(laneLabels(page)).toHaveText(['Hoch', 'Niedrig'])
  })
})

/**
 * #608, #1131: where the filter pill lives. The pill grows in the flow when a filter is set (the columns move with it, no
 * one-frame jump: the motion guard walks it too), the phone's pill is the first item of the page's list and scrolls away
 * with it, and the view trigger is not rendered on day close and the recap.
 */
test.describe('filter pill placement (#608, #1131)', () => {
  const pickInPanel = async (page: Page, topic: string) => {
    const panel = await openView(page)
    await panel.getByTestId('view-topic-chip').filter({ hasText: topic }).click()
  }

  test('the pill grows over 200 ms in the flow and the columns follow', async ({ context, page }) => {
    await seedLocalBoard(context, TASKS, {}, undefined, { once: true })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await gotoBoard(page)
    const before = (await card(page, 'a1').boundingBox())!.y
    const beforeJetzt = (await card(page, 'run').boundingBox())!.y
    await openView(page)
    // Run the 200 ms grow at a tenth of its speed (CDP), so the sampling below does not depend on the runner's speed
    const cdp = await context.newCDPSession(page)
    await cdp.send('Animation.enable')
    await cdp.send('Animation.setPlaybackRate', { playbackRate: 0.1 })
    await viewPanel(page).getByTestId('view-topic-chip').filter({ hasText: 'Baustelle' }).click()
    await expect(page.getByTestId('focus-bar')).toBeVisible()
    // a1 is the first Baustelle card either way, so only the pill moves it; the Jetzt card is never filtered and its list does not change
    const heights: number[] = []
    const jetzt: number[] = []
    for (let i = 0; i < 40; i++) {
      heights.push((await card(page, 'a1').boundingBox())!.y - before)
      jetzt.push((await card(page, 'run').boundingBox())!.y - beforeJetzt)
      await page.waitForTimeout(25)
    }
    await cdp.send('Animation.setPlaybackRate', { playbackRate: 1 })
    let last = -1
    await expect.poll(async () => {
      const y = (await card(page, 'a1').boundingBox())!.y - before
      const settled = y === last
      last = y
      return settled && y > 20
    }).toBe(true)
    const full = last
    expect(heights.some(h => h > 0 && h < full - 4), `the columns moved in one step: ${heights.join(', ')}`).toBe(true)
    expect(heights, 'the columns never move back while the pill grows').toEqual([...heights].sort((x, y) => x - y))
    // The board glide moves a card within its list only: the pill's growth moves the list, so a card counted twice would first be drawn the pill's height above its place (#1209)
    for (const [name, ys] of [['a1', heights], ['Jetzt', jetzt]] as const) {
      expect(Math.min(...ys), `${name} went up before it went down: ${ys.join(', ')}`).toBeGreaterThanOrEqual(-1)
      expect(ys, `${name} never moves back while the pill grows`).toEqual([...ys].sort((x, y) => x - y))
    }
  })

  test('short lists: the pill adds no page scrollbar (#740)', async ({ context, page }) => {
    // Two topics, one card per column: everything fits the viewport on its own
    await seedLocalBoard(context, TASKS.filter(t => ['run', 'a1', 'b1', 'w1', 'd1'].includes(t.id)), {}, undefined, { once: true })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await gotoBoard(page)
    const overflow = () => page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)
    await expect.poll(overflow).toBeLessThanOrEqual(0)
    await pickTopic(page, 'Baustelle')
    await expect(page.getByTestId('focus-pill-topic')).toBeVisible()
    await expect.poll(overflow).toBeLessThanOrEqual(0)
  })

  test('reduced motion: the pill is there at once', async ({ context, page }) => {
    await seedLocalBoard(context, TASKS, {}, undefined, { once: true })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await gotoBoard(page)
    const before = (await card(page, 'a1').boundingBox())!.y
    await pickTopic(page, 'Baustelle')
    await expect(page.getByTestId('focus-pill-topic')).toBeVisible()
    await expect.poll(async () => (await card(page, 'a1').boundingBox())!.y - before).toBeGreaterThan(20)
    expect(await page.getByTestId('focus-bar').evaluate(el => getComputedStyle(el).transitionDuration)).toMatch(/^0s$/)
  })

  const PHONE_TASKS = [...TASKS.filter(t => t.id !== 'run'), ...Array.from({ length: 14 }, (_, i) => task({ id: `f${i}`, title: `Füller ${i}`, status: 0, topic: 'Baustelle' }))]

  test('phone: the pill is the first item of the list, in the flow, and scrolls away with it', async ({ context, page }) => {
    await seedLocalBoard(context, PHONE_TASKS, {}, undefined, { once: true })
    await page.setViewportSize({ width: 390, height: 780 })
    await page.goto('/tasks')
    await expect(card(page, 'a1')).toBeVisible()
    await pickTopic(page, 'Baustelle')
    const pill = page.getByTestId('focus-pill-topic')
    await expect(pill).toBeVisible()
    // Not fixed anywhere up the tree, and inside the Offen page's scroll container
    const fixed = await pill.evaluate((el) => {
      for (let n: Element | null = el; n; n = n.parentElement) if (getComputedStyle(n).position === 'fixed') return true
      return false
    })
    expect(fixed).toBe(false)
    await expect(page.locator('#column-open').getByTestId('focus-pill-topic')).toHaveCount(1)
    const top = (await pill.boundingBox())!.y
    await page.locator('#column-open').evaluate(el => el.scrollBy(0, 400))
    await expect.poll(async () => (await pill.boundingBox())!.y).toBeLessThan(top - 100)
  })

  test('phone: a filter set on a scrolled page brings the pill into view; only one bar is exposed', async ({ context, page }) => {
    await seedLocalBoard(context, PHONE_TASKS, {}, undefined, { once: true })
    await page.setViewportSize({ width: 390, height: 780 })
    await page.goto('/tasks')
    await expect(card(page, 'a1')).toBeVisible()
    await page.locator('#column-open').evaluate(el => el.scrollBy(0, 400))
    await pickInPanel(page, 'Baustelle')
    await closeView(page)
    await expect.poll(async () => page.locator('#column-open').evaluate(el => el.scrollTop)).toBe(0)
    await expect(page.getByTestId('focus-pill-topic')).toBeInViewport()
    // One exposed bar only: the other pages' bars carry no test id
    await expect(page.getByTestId('focus-bar')).toHaveCount(1)
  })

  test('day close hides the view trigger and brings it back; a panel left open is closed', async ({ context, page }) => {
    await seedLocalBoard(context, TASKS, {}, undefined, { once: true })
    for (const size of [{ width: 1280, height: 800 }, { width: 390, height: 780 }]) {
      await page.setViewportSize(size)
      await gotoBoard(page)
      await openView(page)
      await closeView(page)
      const panel = await openMore(page)
      await panel.getByTestId('more-day-close').click()
      await expect(page.getByTestId('day-close-stage')).toBeVisible()
      await expect(trigger(page)).toHaveCount(0)
      await page.getByTestId('day-close-cancel').click()
      await expect(page.getByTestId('day-close-stage')).toBeHidden()
      await expect(trigger(page)).toBeVisible()
      await expect(viewPanel(page)).toHaveCount(0)
    }
  })

  test('the recap hides the view trigger; it is back on the board after it', async ({ context, page }) => {
    await seedNewDayBoard(context, { tasks: newDayTasks().map(t => ({ ...t, topic: 'Büro' })) })
    await page.goto('/tasks')
    await expect(page.getByTestId('new-day-recap')).toBeVisible()
    await expect(trigger(page)).toHaveCount(0)
    await page.getByTestId('recap-continue').click()
    await expect(page.getByTestId('new-day-recap')).toBeHidden()
    await expect(trigger(page)).toBeVisible()
  })
})
