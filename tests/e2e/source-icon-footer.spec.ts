import { test, expect, type Locator, type Page } from '@playwright/test'
import {
  seedLocalBoard,
  seedMixedBoard,
  seedNotionBoard,
  enableSourceOnCard,
  MIXED_SEED_TASKS,
  SEED_TASKS,
  WORST_CASE_FOOTER_CARRY_OVER,
  WORST_CASE_FOOTER_ID,
  WORST_CASE_FOOTER_TASKS,
  type SeedTask,
} from './helpers/seed'
import { openView } from './helpers/boardView'
import { openAddSheet } from './helpers/addSheet'
import { measureMarkContrast } from './helpers/contrast'

/**
 * Source icon in the card footer (#323). The icon shows iff the board holds tasks from 2+ sources;
 * a one-source board is unchanged. The worst-case footer (timebox chip, source icon and pending cloud, carry-over dots,
 * priority) must stay on one row at 390px. The activity badge left the card in #584.
 */

const DESKTOP = { width: 1280, height: 800 }
const MOBILE = { width: 390, height: 844 }

const card = (page: Page, id: string) => page.locator(`.task[data-task-id="${id}"]`)
const sourceIcon = (scope: Locator | Page) => scope.getByTestId('task-source-icon')

const NOW = new Date().toISOString()
const task = (o: Partial<SeedTask> & Pick<SeedTask, 'id' | 'title' | 'status'>): SeedTask => ({
  priority: 1,
  timeSpentSeconds: 0,
  timeBoxSeconds: null,
  topic: null,
  custom: {},
  createdAt: NOW,
  updatedAt: NOW,
  ...o,
})

/** Notion cannot be reached: its fetch fails, so the seeded Notion tasks stay (the stub would replace them) and the cloud can show. */
const blockNotion = (page: Page) => page.route('**/api/notion/**', (route) => route.abort('connectionrefused'))

async function box(locator: Locator) {
  const b = await locator.boundingBox()
  if (!b) throw new Error('element has no box')
  return b
}

test.describe('source icon: shown on a mixed board only', () => {
  test('#1129: off by default: a mixed board shows no icon until "Speicherort auf Karten zeigen" is on in the settings, and none once it is off again', async ({ context, page }) => {
    await seedMixedBoard(context, undefined, { once: true })
    await page.goto('/tasks')
    await expect(page.locator('.task[data-task-id]').first()).toBeVisible()
    await expect(sourceIcon(page)).toHaveCount(0)
    await page.goto('/settings?tab=board')
    const toggle = page.getByRole('switch', { name: 'Speicherort auf Karten zeigen' })
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await expect(toggle).toHaveAccessibleDescription(/Nur wenn deine Aufgaben aus mehreren Speicherorten kommen/)
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    await page.goto('/tasks')
    await expect(sourceIcon(page).first()).toBeVisible()
    await page.goto('/settings?tab=board')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await page.goto('/tasks')
    await expect(page.locator('.task[data-task-id]').first()).toBeVisible()
    await expect(sourceIcon(page)).toHaveCount(0)
  })

  test('every card of a mixed board has one, in all four columns, named after its source, except under the Jetzt bar', async ({ context, page }) => {
    await seedMixedBoard(context)
    await enableSourceOnCard(context)
    await page.goto('/tasks')
    await expect(card(page, 'local-open-1')).toBeVisible()

    for (const t of MIXED_SEED_TASKS) {
      const icon = sourceIcon(card(page, t.id))
      // The Jetzt card (the stub gives it a timebox) shows the full-width bar, which hides the icon (#704)
      if (t.id === 'page-2') {
        await expect(icon, t.id).toHaveCount(0)
        continue
      }
      await expect(icon, t.id).toHaveCount(1)
      await expect(icon, t.id).toHaveAttribute('aria-label', t.source === 'local' ? 'Lokal' : 'Notion')
    }
    // Erledigt cards included (requirement 4)
    await expect(sourceIcon(page.locator('#column-done-list .task'))).toHaveCount(2)
    // One announcement per card: the icon is no tab stop
    expect(await sourceIcon(page).evaluateAll((els) => els.filter((el) => el.hasAttribute('tabindex')).length)).toBe(0)
  })

  test('a Local-only board shows no icon', async ({ context, page }) => {
    await seedLocalBoard(context)
    await enableSourceOnCard(context)
    await page.goto('/tasks')
    await expect(card(page, SEED_TASKS[0]!.id)).toBeVisible()
    await expect(sourceIcon(page)).toHaveCount(0)
  })

  test('a Notion-only board shows no icon', async ({ context, page }) => {
    await seedNotionBoard(context)
    await enableSourceOnCard(context)
    await page.goto('/tasks')
    await expect(page.locator('.task').first()).toBeVisible()
    await expect(sourceIcon(page)).toHaveCount(0)
  })

  test('a connected but empty second source shows no icon (Notion connected, only Local tasks)', async ({ context, page }) => {
    await seedMixedBoard(context, MIXED_SEED_TASKS.filter((t) => t.source === 'local'))
    await enableSourceOnCard(context)
    await blockNotion(page)
    await page.goto('/tasks')
    await expect(card(page, 'local-open-1')).toBeVisible()
    await expect(sourceIcon(page)).toHaveCount(0)
  })

  test('"Alle" on a one-source board shows no icon in either column (#609)', async ({ context, page }) => {
    await seedLocalBoard(context, SEED_TASKS.map((t, i) => (i === 0 ? { ...t, status: 0, notPlanned: true } : t)))
    await enableSourceOnCard(context)
    await page.goto('/all')
    await expect(page.getByTestId('not-planned').locator('.task')).toHaveCount(1)
    await expect(page.locator('#column-open .task').first()).toBeVisible()
    await expect(sourceIcon(page)).toHaveCount(0)
  })

  test('"Alle" on a mixed board shows the icon on every card of both columns (#609)', async ({ context, page }) => {
    await seedMixedBoard(context, MIXED_SEED_TASKS.map((t) => (t.id === 'local-open-1' ? { ...t, status: 0, notPlanned: true } : t)))
    await enableSourceOnCard(context)
    await page.goto('/all')
    const side = page.getByTestId('not-planned')
    await expect(side.locator('.task')).toHaveCount(1)
    await expect(sourceIcon(side)).toHaveCount(1)
    const open = page.locator('#column-open .task')
    await expect(open.first()).toBeVisible()
    const n = await open.count()
    expect(n).toBeGreaterThan(0)
    await expect(sourceIcon(page.locator('#column-open'))).toHaveCount(n)
  })

  test('the add sheet draft card has none', async ({ context, page }) => {
    await seedMixedBoard(context)
    await enableSourceOnCard(context)
    await page.goto('/tasks')
    await expect(card(page, 'local-open-1')).toBeVisible()
    await openAddSheet(page)
    const draft = page.getByTestId('task-draft-card')
    await expect(draft).toBeVisible()
    await expect(sourceIcon(draft)).toHaveCount(0)
  })
})

  test('in Jetzt the bar spans the whole footer and hides the icon (#471, #704)', async ({ context, page }) => {
    await seedMixedBoard(context, MIXED_SEED_TASKS.map((t) => (t.id === 'page-2' ? { ...t, timeBoxSeconds: 1800, timeSpentSeconds: 600 } : t)))
    await enableSourceOnCard(context)
    await blockNotion(page)
    await page.goto('/tasks')
    const jetzt = card(page, 'page-2')
    const chip = jetzt.getByTestId('task-progress-chip')
    await expect(chip).toHaveClass(/chip--now/)
    await expect(sourceIcon(jetzt)).toHaveCount(0)
    await expect(jetzt.getByTestId('task-footer-lead')).toHaveJSProperty('inert', true)
    // The bar springs wide: poll until it has settled on the footer's end
    await expect.poll(async () => {
      const footer = await box(jetzt.locator('[data-slot="footer"] .task-footer'))
      const bar = await box(chip)
      return {
        barStartsAtFooter: Math.abs(bar.x - footer.x) <= 2,
        barEndsAtFooter: Math.abs(bar.x + bar.width - (footer.x + footer.width)) <= 2,
      }
    }, { timeout: 5000 }).toEqual({ barStartsAtFooter: true, barEndsAtFooter: true })
  })

for (const { name, viewport } of [{ name: '1280px', viewport: DESKTOP }, { name: '390px', viewport: MOBILE }]) {
  test.describe(`worst-case footer at ${name}`, () => {
    test.use({ viewport })

    test('stays on one row, keeps the right group clear and does not grow the card', async ({ context, page, browser }) => {
      await seedMixedBoard(context, WORST_CASE_FOOTER_TASKS, { carryOverByTaskId: WORST_CASE_FOOTER_CARRY_OVER })
      await enableSourceOnCard(context)
      await blockNotion(page)
      await page.goto('/tasks')
      const worst = card(page, WORST_CASE_FOOTER_ID)
      await expect(worst).toBeVisible()
      await expect(worst.getByTestId('task-save-pending')).toBeVisible()
      await expect(sourceIcon(worst)).toBeVisible()
      await expect(worst.getByTestId('carry-over-dots')).toBeVisible()

      // Layout can still settle (fonts, the offline cloud): retry the geometry until it holds
      let cardBox = await box(worst)
      await expect(async () => {
        // Order (#471): the source icon at the far left, the cloud 4px to its right, then the timebox chip, then the dots; no activity badge
        const chip = await box(worst.getByTestId('task-progress-chip'))
        const icon = await box(sourceIcon(worst))
        const cloud = await box(worst.getByTestId('task-save-pending'))
        const dots = await box(worst.getByTestId('carry-over-dots'))
        // The chip never shrinks (the dots clip first): its label is not cut off
        const chipClip = await worst.getByTestId('task-progress-chip').evaluate((el) => el.scrollWidth - el.clientWidth)
        expect(chipClip).toBeLessThanOrEqual(1)
        const footerStart = (await box(worst.locator('[data-slot="footer"] .task-footer'))).x
        expect(Math.abs(icon.x - footerStart)).toBeLessThanOrEqual(1)
        expect(cloud.x - (icon.x + icon.width)).toBeCloseTo(4, 0)
        expect(chip.x).toBeGreaterThanOrEqual(cloud.x + cloud.width - 1)
        expect(dots.x).toBeGreaterThanOrEqual(chip.x + chip.width - 1)
        await expect(worst.locator('[data-slot="footer"]').getByText('Konzeption und Abstimmung')).toHaveCount(0)

        // One row: every footer item is vertically inside the footer row, none below another
        const footer = await box(worst.locator('[data-slot="footer"] .task-footer'))
        const right = await box(worst.locator('[data-slot="footer"] .task-footer > div').last())
        for (const item of [chip, icon, cloud, dots, right]) {
          expect(item.y).toBeGreaterThanOrEqual(footer.y - 1)
          expect(item.y + item.height).toBeLessThanOrEqual(footer.y + footer.height + 1)
        }
        const centres = [chip, icon, cloud, dots].map((b) => b.y + b.height / 2)
        expect(Math.max(...centres) - Math.min(...centres)).toBeLessThan(6)
        // Nothing overlaps the right group, nothing leaves the card
        expect(dots.x + dots.width).toBeLessThanOrEqual(right.x + 1)
        cardBox = await box(worst)
        expect(right.x + right.width).toBeLessThanOrEqual(cardBox.x + cardBox.width + 1)
        // Single-line footer: the row stays at its 1.75rem minimum (a wrapped item would make it taller)
        expect(footer.height).toBeLessThanOrEqual(29)
      }).toPass()

      // Card height: not larger than the same card on a one-source board (no icon)
      const soloContext = await browser.newContext({ viewport })
      const solo = await soloContext.newPage()
      await seedMixedBoard(soloContext, WORST_CASE_FOOTER_TASKS.filter((t) => t.source === 'notion'), { carryOverByTaskId: WORST_CASE_FOOTER_CARRY_OVER })
      await enableSourceOnCard(soloContext)
      await blockNotion(solo)
      await solo.goto('/tasks')
      const soloCard = card(solo, WORST_CASE_FOOTER_ID)
      await expect(soloCard).toBeVisible()
      await expect(sourceIcon(solo)).toHaveCount(0)
      const soloHeight = (await box(soloCard)).height
      await soloContext.close()
      expect(cardBox.height).toBeLessThanOrEqual(soloHeight + 0.5)
    })

    test('an overflowing footer keeps the chip label whole (the dots clip first)', async ({ context, page }) => {
      // Narrower than the worst-case card needs: the footer overflows and the lead group has to shrink
      await page.setViewportSize({ width: 280, height: 700 })
      await seedMixedBoard(context, WORST_CASE_FOOTER_TASKS, { carryOverByTaskId: WORST_CASE_FOOTER_CARRY_OVER })
      await enableSourceOnCard(context)
      await blockNotion(page)
      await page.goto('/tasks')
      const chip = card(page, WORST_CASE_FOOTER_ID).getByTestId('task-progress-chip')
      await expect(chip).toBeVisible()
      await expect(async () => {
        expect(await chip.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
      }).toPass()
    })

    test('the same card inside a stack keeps the footer on one row', async ({ context, page }) => {
      const stacked = WORST_CASE_FOOTER_TASKS.map((t) => ({ ...t, topic: 'Backend' }))
      await seedMixedBoard(context, stacked, { carryOverByTaskId: WORST_CASE_FOOTER_CARRY_OVER, grouping: { enabled: true, key: 'topic' } })
      await enableSourceOnCard(context)
      await blockNotion(page)
      await page.goto('/tasks')
      const stack = page.locator('#column-open-list .task-stack')
      await expect(stack).toBeVisible()
      const front = stack.locator('.task').first()
      await expect(async () => {
        const footer = await box(front.locator('[data-slot="footer"] .task-footer'))
        const right = await box(front.locator('[data-slot="footer"] .task-footer > div').last())
        expect(right.x + right.width).toBeLessThanOrEqual((await box(front)).x + (await box(front)).width + 1)
        const dots = await box(front.getByTestId('carry-over-dots'))
        expect(dots.x + dots.width).toBeLessThanOrEqual(right.x + 1)
        expect(Math.abs(dots.y + dots.height / 2 - (right.y + right.height / 2))).toBeLessThan(8)
        expect(footer.y).toBeLessThanOrEqual(dots.y)
      }).toPass()
    })
  })
}

test.describe('grouping on a mixed board', () => {
  test.use({ viewport: DESKTOP })

  test('same-named topics stack across sources, with the icon', async ({ context, page }) => {
    const tasks = [
      task({ id: 'l1', title: 'Lokal API', status: 0, topic: 'Backend', source: 'local', externalId: null }),
      task({ id: 'n1', title: 'Notion API', status: 0, topic: 'Backend', source: 'notion', externalId: 'n1' }),
    ]
    await seedMixedBoard(context, tasks, { grouping: { enabled: true, key: 'topic' } })
    await enableSourceOnCard(context)
    await blockNotion(page)
    await page.goto('/tasks')
    const stack = page.locator('#column-open-list .task-stack')
    await expect(stack).toHaveCount(1)
    await expect(stack).toHaveAttribute('data-stack-size', '2')
    await expect(sourceIcon(stack)).toHaveCount(2)
  })

  test('the grouping menu offers no custom property; a persisted custom key falls back to topic', async ({ context, page }) => {
    await seedMixedBoard(context, MIXED_SEED_TASKS, {
      grouping: { enabled: true, key: 'custom:bereich' },
      notionConfig: {
        propertyMapping: {
          title: 'Name', status: 'Status', dueDate: null, priority: null, timeBox: 'Timebox', timeSpent: 'Aufwand', timeSpentUnit: 'minutes',
          customProperties: [{ name: 'Bereich', type: 'select', enabled: true, key: 'bereich' }],
        },
      },
    })
    await enableSourceOnCard(context)
    await page.goto('/tasks')
    await expect(card(page, 'local-open-1')).toBeVisible()
    // "Karten stapeln" is one segmented choice since #1131 round 2, "Aus" its first option
    const options = (await openView(page)).getByRole('radiogroup', { name: 'Karten stapeln' }).getByRole('radio')
    await expect(options).toHaveText(['Aus', 'Thema', 'Aktivität', 'Priorität'])
    await expect(options.nth(1)).toHaveAttribute('aria-checked', 'true') // the persisted custom key is not offered: the board shows the first property
  })

  test('a Notion-only board keeps its custom property option', async ({ context, page }) => {
    await seedNotionBoard(context, undefined, {
      propertyMapping: {
          title: 'Name', status: 'Status', dueDate: null, priority: null, timeBox: 'Timebox', timeSpent: 'Aufwand', timeSpentUnit: 'minutes',
          customProperties: [{ name: 'Bereich', type: 'select', enabled: true, key: 'bereich' }],
      },
    })
    await enableSourceOnCard(context)
    await page.goto('/tasks')
    await expect(page.locator('.task').first()).toBeVisible()
    const panel = await openView(page)
    // Aus, Thema, Aktivität, Priorität and the custom property "Bereich"
    await expect(panel.getByRole('radiogroup', { name: 'Karten stapeln' }).getByRole('radio')).toHaveCount(5)
    await expect(panel.getByRole('radiogroup', { name: 'Karten stapeln' }).getByRole('radio').nth(4)).toHaveText('Bereich')
  })
})

test.describe('the quiet footer slots reach 3:1 (#1101, WCAG 1.4.11)', () => {
  test.use({ viewport: DESKTOP })

  test('source icon, cloud and carry-over dots each read at least 3:1 on the card and stay lighter than the footer text ink', async ({ context, page }) => {
    await seedMixedBoard(context, WORST_CASE_FOOTER_TASKS, { carryOverByTaskId: WORST_CASE_FOOTER_CARRY_OVER })
    await enableSourceOnCard(context)
    await blockNotion(page)
    await page.goto('/tasks')
    const worst = card(page, WORST_CASE_FOOTER_ID)
    const cloud = worst.getByTestId('task-save-pending')
    await expect(cloud).toBeVisible()
    await expect(sourceIcon(worst)).toBeVisible()
    await expect(worst.getByTestId('carry-over-dots')).toBeVisible()

    const marks = {
      'source icon': await measureMarkContrast(sourceIcon(worst).first()),
      cloud: await measureMarkContrast(cloud),
      'carry-over dot': await measureMarkContrast(worst.locator('.carry-over-dot').first(), 'backgroundColor'),
    }
    for (const [name, { ratio, ink }] of Object.entries(marks)) {
      expect(ratio, `${name}: ${ratio.toFixed(2)}:1 (rgba ${[ink.r, ink.g, ink.b].map(Math.round).join(', ')}, ${ink.a.toFixed(2)})`).toBeGreaterThanOrEqual(3)
      // Quiet stays quiet: lighter than the footer's text ink (neutral-500, ~5.5:1)
      expect(ratio, `${name} is not louder than the footer text`).toBeLessThan(5)
    }
    // The dots carry no fade of their own: the ink is the whole look
    expect(marks['carry-over dot'].ink.a).toBe(1)
  })
})
