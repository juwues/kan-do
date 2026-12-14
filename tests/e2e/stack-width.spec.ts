import { test, expect, type Locator, type Page } from './helpers/test'
import { seedLocalBoard, type SeedTask } from './helpers/seed'
import { settleAnimations } from './helpers/settle'
import { pickUp } from './helpers/dnd'

/**
 * Stack width (#641): a collapsed stack and an expanded stack's header follow their column down like a
 * card does (`min(var(--task-stack-width), 100%)`), instead of keeping the full width of a wide window. At the
 * desktop app's 800px window the column is 267px and the card 187px. The card's own box (#938, #939) is held here too:
 * the footer stays at one offset on every card, and on "Alle" every card has one width.
 */

const NOW = new Date().toISOString()
const task = (id: string, title: string, topic: string | null): SeedTask => ({
  id,
  title,
  status: 0,
  priority: 1,
  activity: null,
  topic,
  topicColorCode: null,
  timeSpentSeconds: 0,
  timeBoxSeconds: null,
  custom: {},
  createdAt: NOW,
  updatedAt: NOW,
})

const SEED = [
  task('p1', 'Plain eins', null),
  ...[1, 2, 3].map((n) => task(`s${n}`, `Konzept ${n}`, 'Design')),
]

const LIST = '#column-open-list'

const width = async (loc: Locator) => (await loc.boundingBox())!

async function openBoard(page: Page, context: Parameters<typeof seedLocalBoard>[0], viewportWidth: number) {
  await page.setViewportSize({ width: viewportWidth, height: 1000 })
  await seedLocalBoard(context, SEED, {}, { enabled: true, key: 'topic' })
  await page.goto('/tasks')
  await expect(page.locator(`${LIST} .task-stack`)).toBeVisible()
  await settleAnimations(page)
}

for (const [label, viewportWidth, cardWidth] of [
  ['800px desktop app window', 800, 187],
  ['1280px desktop', 1280, 245],
  ['390px mobile', 390, 308],
] as const) {
  test(`a collapsed stack is as wide as a plain card in its column, ${label} (#641)`, async ({ page, context }) => {
    await openBoard(page, context, viewportWidth)
    const card = await width(page.locator(`${LIST} .task-wrapper .task`).first())
    const stack = await width(page.locator(`${LIST} .task-stack`))
    const column = await width(page.locator(LIST))

    expect(Math.abs(stack.width - card.width)).toBeLessThanOrEqual(1)
    expect(Math.abs(stack.x - card.x)).toBeLessThanOrEqual(1)
    expect(stack.x + stack.width).toBeLessThanOrEqual(column.x + column.width + 1)
    expect(stack.x).toBeGreaterThanOrEqual(column.x - 1)
    expect(card.width).toBeCloseTo(cardWidth, -1)
  })
}

test('an expanded stack header is as wide as the cards under it at 800px (#641)', async ({ page, context }) => {
  await openBoard(page, context, 800)
  await page.locator(`${LIST} .task-stack__control`).click()
  const header = page.locator(`${LIST} [data-stack-header="Design"]`)
  await expect(header).toBeVisible()
  await settleAnimations(page)

  const head = await width(header)
  const member = await width(page.locator(`${LIST} .task-wrapper .task`).nth(1))
  const column = await width(page.locator(LIST))
  expect(Math.abs(head.width - member.width)).toBeLessThanOrEqual(1)
  expect(head.x + head.width).toBeLessThanOrEqual(column.x + column.width + 1)
  const close = await width(header.locator('button'))
  expect(close.x + close.width).toBeLessThanOrEqual(head.x + head.width + 1)
})

test('the floating stack face has the width of the stack it was lifted from at 800px (#641)', async ({ page, context }) => {
  await openBoard(page, context, 800)
  const stack = page.locator(`${LIST} .task-stack`)
  const source = (await width(stack)).width
  await pickUp(page, stack)
  // offsetWidth ignores the preview's 2deg tilt, which widens its bounding box
  const preview = await page.locator('.kando-dnd-preview.task-stack').evaluate((el) => (el as HTMLElement).offsetWidth)
  expect(Math.abs(preview - source)).toBeLessThanOrEqual(1)
  await page.mouse.up()
})

const BOX_TITLE = 'Quartalsabschluss vorbereiten, Belege sortieren und Rückfragen der Steuerberatung klären und danach ablegen'

test('the footer stays at one offset from the card top, whatever the topic and the length of the title; the card keeps its height (#938)', async ({ page, context }) => {
  await page.setViewportSize({ width: 1280, height: 1000 })
  await seedLocalBoard(context, [
    task('f1', 'Kurz', null),
    task('f2', 'Kurz mit Thema', 'Design'),
    task('f3', BOX_TITLE, null),
    task('f4', BOX_TITLE, 'Design'),
  ])
  await page.goto('/tasks')
  await expect(page.locator('#column-open-list .task-wrapper .task')).toHaveCount(4)
  await settleAnimations(page)
  const offsets: number[] = []
  for (const id of ['f1', 'f2', 'f3', 'f4']) {
    const card = page.locator(`.task[data-task-id="${id}"]`)
    const cardBox = await width(card)
    const footer = await width(card.locator('.task-footer'))
    expect(Math.round(cardBox.height), id).toBe(132)
    offsets.push(Math.round(footer.y - cardBox.y))
  }
  expect(new Set(offsets).size, `footer offsets ${offsets}`).toBe(1)
  // a topic does not take the third line away: the title still shows three lines before its ellipsis
  const title = page.locator('.task[data-task-id="f4"] .task-title-text')
  const { height, lineHeight } = await title.evaluate((el) => ({ height: el.getBoundingClientRect().height, lineHeight: parseFloat(getComputedStyle(el).lineHeight) }))
  expect(Math.round(height / lineHeight)).toBe(3)
})

for (const viewportWidth of [994, 1440]) {
  test(`on "Alle" every card, planned or not, has the one desktop width at ${viewportWidth}px (#939)`, async ({ page, context }) => {
    await page.setViewportSize({ width: viewportWidth, height: 1000 })
    const open = [1, 2, 3].map((n) => task(`o${n}`, `Geplant ${n}`, n === 1 ? 'Design' : null))
    const held = [1, 2, 3, 4].map((n) => ({ ...task(`h${n}`, `Nicht geplant ${n}`, null), notPlanned: true as const }))
    await seedLocalBoard(context, [...open, ...held])
    await page.goto('/all')
    await expect(page.locator('.board')).toHaveAttribute('data-place', 'all')
    await expect(page.locator('.task[data-task-id]')).toHaveCount(7)
    await settleAnimations(page)
    const widths = await page.locator('.task[data-task-id]').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().width)))
    expect(widths.every((w) => w === 245), `card widths ${widths}`).toBe(true)
  })
}
