import { test, expect, type Locator, type Page } from './helpers/test'
import { center } from './helpers/dnd'
import { PHONE_FLOOR, undersizedControls } from './helpers/hitArea'
import { settleAnimations } from './helpers/settle'
import { expectedRing, ringOf } from './helpers/focusRing'
import { LONG_TITLE, SEED_TASKS, seedLocalBoard, seedMixedBoard, type SeedTask } from './helpers/seed'

/**
 * Sub tasks (#940): the checklist in the task sheet's tab "Teilaufgaben" and the next step on the board card.
 * A Local board: the list lives in the stored task, so every case reads `tasks-store` for what was kept.
 */

const ROWS = [
  { id: 'sub-1', title: 'Ziele sammeln', done: true },
  { id: 'sub-2', title: 'Gliederung skizzieren', done: false },
  { id: 'sub-3', title: 'Erste Fassung schreiben', done: false },
]

/** The seed board with a checklist on the first Offen card (`seed-open-1`, "Konzept ausarbeiten"). */
const withRows = (rows = ROWS): SeedTask[] => SEED_TASKS.map((task) => (task.id === 'seed-open-1' ? { ...task, subtasks: rows } : task))

/** The stored sub tasks of a task: `[title, done]` in list order. */
const storedRows = (page: Page, taskId: string) => page.evaluate((id) => {
  const store = JSON.parse(localStorage.getItem('tasks-store') ?? '{}') as { tasks?: { id: string, status: number, subtasks?: { title: string, done: boolean }[] }[] }
  return (store.tasks?.find((task) => task.id === id)?.subtasks ?? []).map((row) => [row.title, row.done])
}, taskId)

const storedStatus = (page: Page, taskId: string) => page.evaluate((id) => {
  const store = JSON.parse(localStorage.getItem('tasks-store') ?? '{}') as { tasks?: { id: string, status: number }[] }
  return store.tasks?.find((task) => task.id === id)?.status
}, taskId)

/** Opens the task's sheet on the tab "Teilaufgaben" and returns the checklist. */
async function openChecklist(page: Page, taskId = 'seed-open-1'): Promise<Locator> {
  await page.goto(`/tasks/${taskId}`)
  await page.getByRole('tab', { name: /^Teilaufgaben/ }).click()
  const list = page.getByTestId('subtask-checklist')
  await expect(list).toBeVisible()
  return list
}

/** Presses Tab until `target` has the focus; fails when it is never reached (outside the focus trap). */
async function tabTo(page: Page, target: Locator, max = 60): Promise<void> {
  for (let step = 0; step < max; step++) {
    if (await target.evaluate((element) => element === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  throw new Error(`Tab never reached the target in ${max} steps`)
}

const titles = (list: Locator) => list.getByTestId('subtask-row').evaluateAll((rows) => rows.map((row) => row.querySelector('[data-inline-editable]')?.textContent?.trim() ?? ''))
const card = (page: Page, title: string) => page.locator('.board .task', { hasText: title })

/** A tick on the card holds the ticked step for a moment, then the next one slides in: wait until the line has settled */
async function stepSettled(task: Locator) {
  await expect(task.locator('[data-acknowledged]')).toHaveCount(1)
  await expect(task.locator('[data-acknowledged]')).toHaveCount(0)
}

test.describe('the checklist in the task sheet', () => {
  test('empty: the same add row as a filled list; it opens the field, Enter adds a row and the focus stays in the field', async ({ context, page }) => {
    await seedLocalBoard(context)
    const list = await openChecklist(page, 'seed-open-2')
    // Nothing but the add row (#1250): no dashed slot, no sentence, no hint
    const open = list.getByTestId('subtask-add-open')
    await expect(list.getByRole('button')).toHaveCount(1)
    await expect(open).toHaveText('Teilaufgabe hinzufügen')
    await expect(open).toHaveAccessibleName('Teilaufgabe hinzufügen')
    await expect(list.getByTestId('empty-state-slot')).toHaveCount(0)
    await expect(list.getByText('Erster Schritt')).toHaveCount(0)
    await expect(list.getByTestId('subtask-rows')).toHaveCount(0)
    // The web build has no Apple Intelligence: no suggestion row
    await expect(list.getByTestId('subtask-suggest')).toHaveCount(0)
    await expect(page.getByTestId('subtask-tab-count')).toHaveCount(0)

    // Escape closes the field again and gives the focus back to the add row
    await open.click()
    const add = list.getByRole('textbox', { name: 'Teilaufgabe hinzufügen' })
    await expect(add).toBeFocused()
    await expect(open).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(open).toBeFocused()

    await open.click()
    await add.fill('Kapitel 1 lesen')
    await add.press('Enter')
    await expect(add).toBeFocused()
    await expect(add).toHaveValue('')
    await page.keyboard.type('Notizen machen')
    await page.keyboard.press('Enter')
    // An empty Enter adds nothing
    await page.keyboard.press('Enter')

    await expect(list.getByRole('list', { name: 'Teilaufgaben' }).getByRole('listitem')).toHaveCount(2)
    await expect.poll(() => storedRows(page, 'seed-open-2')).toEqual([['Kapitel 1 lesen', false], ['Notizen machen', false]])
    await expect(page.getByTestId('subtask-tab-count')).toContainText('0/2')
    await expect(page.getByRole('tab', { name: /^Teilaufgaben/ })).toHaveAccessibleName(/0 von 2 Teilaufgaben erledigt/)
  })

  test('a pasted list becomes one row per line with the list marks cut off; a one-line paste is ordinary text', async ({ context, page }) => {
    await seedLocalBoard(context)
    const list = await openChecklist(page, 'seed-open-2')
    await list.getByTestId('subtask-add-open').click()
    const add = list.getByRole('textbox', { name: 'Teilaufgabe hinzufügen' })
    await add.focus()
    const paste = (text: string) => add.evaluate((input, value) => {
      const data = new DataTransfer()
      data.setData('text/plain', value)
      return input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    }, text)

    // A list: the paste is taken over (default prevented) and becomes rows
    expect(await paste('- Angebot schreiben\n2. Zahlen prüfen\n\n[ ] Folien bauen')).toBe(false)
    await expect.poll(() => storedRows(page, 'seed-open-2')).toEqual([['Angebot schreiben', false], ['Zahlen prüfen', false], ['Folien bauen', false]])
    // One line: left to the field
    expect(await paste('nur eine Zeile')).toBe(true)
    await expect(list.getByTestId('subtask-row')).toHaveCount(3)
  })

  test('tick, rename (empty is refused) and delete with undo', async ({ context, page }) => {
    await seedLocalBoard(context, withRows())
    const list = await openChecklist(page)
    await expect(page.getByTestId('subtask-tab-count')).toContainText('1/3')

    // Tick: the row stays where it is
    await list.getByRole('checkbox', { name: 'Gliederung skizzieren' }).click()
    await expect.poll(() => storedRows(page, 'seed-open-1')).toEqual([['Ziele sammeln', true], ['Gliederung skizzieren', true], ['Erste Fassung schreiben', false]])
    await expect(page.getByTestId('subtask-tab-count')).toContainText('2/3')

    // Rename in place
    const third = list.getByTestId('subtask-row').nth(2)
    await third.locator('[data-inline-editable] [role="button"]').click()
    const input = third.getByRole('textbox')
    await input.fill('Erste Fassung tippen')
    await input.press('Enter')
    await expect.poll(() => titles(list)).toEqual(['Ziele sammeln', 'Gliederung skizzieren', 'Erste Fassung tippen'])
    // An empty title is refused: the row keeps its title
    await third.locator('[data-inline-editable] [role="button"]').click()
    await third.getByRole('textbox').fill('')
    await third.getByRole('textbox').press('Enter')
    await expect(third.getByRole('textbox')).toHaveCount(0)
    await expect.poll(() => storedRows(page, 'seed-open-1').then((rows) => rows[2])).toEqual(['Erste Fassung tippen', false])

    // Delete acts at once; the toast brings the row back where it stood
    await list.getByRole('button', { name: '„Gliederung skizzieren“ löschen' }).click()
    await expect.poll(() => titles(list)).toEqual(['Ziele sammeln', 'Erste Fassung tippen'])
    // eslint-disable-next-line kan-do/no-page-wide-toast-text -- baseline #1243
    await expect(page.getByText('Teilaufgabe gelöscht').first()).toBeVisible()
    // By role inside the sheet (#991): the toast renders in the open modal, so the accessibility tree has it
    await page.getByRole('dialog').getByRole('button', { name: 'Rückgängig' }).click()
    await expect.poll(() => storedRows(page, 'seed-open-1')).toEqual([['Ziele sammeln', true], ['Gliederung skizzieren', true], ['Erste Fassung tippen', false]])
  })

  test('the undo toast over the open sheet is reached with Tab and works with Enter; the sheet stays open with the focus in it (#991)', async ({ context, page }) => {
    await seedLocalBoard(context, withRows())
    const list = await openChecklist(page)
    const sheet = page.getByRole('dialog')
    await list.getByRole('button', { name: '„Gliederung skizzieren“ löschen' }).click()
    const undo = sheet.getByRole('button', { name: 'Rückgängig' })
    await expect(undo).toBeVisible()
    // The toast is inside the sheet's focus trap: Tab from the last control of the sheet lands on it
    await tabTo(page, undo)
    // The one focus ring (#1019, DESIGN.md "States"): forest green at 70 %, not Nuxt UI's grey 25 % halo
    await expect.poll(() => ringOf(undo)).toEqual(await expectedRing(page))
    await page.keyboard.press('Enter')
    await expect.poll(() => titles(list)).toEqual(['Ziele sammeln', 'Gliederung skizzieren', 'Erste Fassung schreiben'])
    await expect(sheet).toBeVisible()
    await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(true)
  })

  test('Escape on a toast closes only the toast; closing the sheet hands a standing toast back to the window (#991)', async ({ context, page }) => {
    await seedLocalBoard(context, withRows())
    const list = await openChecklist(page)
    const sheet = page.getByRole('dialog')
    await list.getByRole('button', { name: '„Gliederung skizzieren“ löschen' }).click()
    const undo = sheet.getByRole('button', { name: 'Rückgängig' })
    await tabTo(page, undo)
    await page.keyboard.press('Escape')
    // eslint-disable-next-line kan-do/no-page-wide-toast-text -- baseline #1243
    await expect(page.getByText('Teilaufgabe gelöscht')).toHaveCount(0)
    await expect(sheet).toBeVisible()

    // A second toast, then the sheet closes: the toast stays on screen outside it, its action still works
    await list.getByRole('button', { name: '„Ziele sammeln“ löschen' }).click()
    await expect(sheet.getByText('Teilaufgabe gelöscht')).toBeVisible()
    // The sheet's close button is the first "Schließen" in it (first in its tab order, kd#201); the toast's own close follows
    await sheet.getByRole('button', { name: 'Schließen' }).first().click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    // In the toast list itself: reka's hidden announce copy of the text goes after a second
    const toast = page.locator('[data-slot="viewport"]').getByText('Teilaufgabe gelöscht')
    await expect(toast).toBeVisible()
    await expect(toast).toBeInViewport()
    await page.getByRole('button', { name: 'Rückgängig' }).click()
    await expect.poll(() => storedRows(page, 'seed-open-1').then((rows) => rows.map(([title]) => title))).toEqual(['Ziele sammeln', 'Erste Fassung schreiben'])
  })

  test('the keyboard moves a row with the arrow keys on its handle: focus stays, the new place is announced', async ({ context, page }) => {
    await seedLocalBoard(context, withRows())
    const list = await openChecklist(page)
    const handle = list.getByRole('button', { name: '„Ziele sammeln“ verschieben' })
    await handle.focus()
    await page.keyboard.press('ArrowDown')
    await expect.poll(() => titles(list)).toEqual(['Gliederung skizzieren', 'Ziele sammeln', 'Erste Fassung schreiben'])
    await expect(handle).toBeFocused()
    await expect(list.getByTestId('subtask-live')).toHaveText('„Ziele sammeln“ steht jetzt an Position 2 von 3.')
    await page.keyboard.press('ArrowDown')
    // The last place: one more step changes nothing
    await page.keyboard.press('ArrowDown')
    await expect.poll(() => storedRows(page, 'seed-open-1').then((rows) => rows.map(([title]) => title))).toEqual(['Gliederung skizzieren', 'Erste Fassung schreiben', 'Ziele sammeln'])
    await page.keyboard.press('ArrowUp')
    await expect.poll(() => titles(list)).toEqual(['Gliederung skizzieren', 'Ziele sammeln', 'Erste Fassung schreiben'])
    await expect(handle).toBeFocused()
  })

  test('a drag by the handle reorders the list; the sheet stays open', async ({ context, page }) => {
    await seedLocalBoard(context, withRows())
    const list = await openChecklist(page)
    const rows = list.getByTestId('subtask-row')
    const from = await center(rows.nth(0).getByTestId('subtask-handle'))
    const to = await center(rows.nth(2))
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x, from.y + 8, { steps: 4 })
    await page.mouse.move(from.x, to.y + 6, { steps: 20 })
    await expect.poll(() => rows.evaluateAll((all) => all.findIndex((row) => row.classList.contains('subtask-row--dragging')))).toBe(2)
    await page.mouse.up()
    await expect.poll(() => storedRows(page, 'seed-open-1').then((stored) => stored.map(([title]) => title))).toEqual(['Gliederung skizzieren', 'Erste Fassung schreiben', 'Ziele sammeln'])
    await expect(list).toBeVisible()
    await expect(list.getByTestId('subtask-live')).toHaveText('„Ziele sammeln“ steht jetzt an Position 3 von 3.')
  })

  test('desktop: the checkbox starts on the tab bar\'s left edge; the handle stands in the gutter and shows on hover and on focus (#1251)', async ({ context, page }) => {
    await seedLocalBoard(context, withRows())
    const list = await openChecklist(page)
    const tabs = (await page.getByTestId('task-detail-tabs').getByRole('tablist').boundingBox())!
    const row = list.getByTestId('subtask-row').first()
    const handle = row.getByTestId('subtask-handle')
    const x = async (target: Locator) => (await target.boundingBox())!.x

    // At rest and hovered: the checkbox and the add row's plus on the tab bar's edge, the handle left of the row, shown only with the row
    await expect(handle).toHaveCSS('opacity', '0')
    expect(await x(row.getByTestId('subtask-check'))).toBeCloseTo(tabs.x, 0)
    expect(await x(list.locator('.subtask-add-cta .subtask-row__plus'))).toBeCloseTo(tabs.x, 0)
    await row.hover()
    await expect(handle).toHaveCSS('opacity', '1')
    const box = (await handle.boundingBox())!
    expect(box.x + box.width).toBeCloseTo((await row.boundingBox())!.x, 0)
    expect(box.x).toBeGreaterThanOrEqual(tabs.x - 28 + 3)
    expect(await x(row.getByTestId('subtask-check'))).toBeCloseTo(tabs.x, 0)
    // The pointer may go on to the handle itself
    await handle.hover()
    await expect(handle).toHaveCSS('opacity', '1')

    // Keyboard: the handle is the row's first stop and shows with its focus
    await page.mouse.move(0, 0)
    await expect(handle).toHaveCSS('opacity', '0')
    await handle.focus()
    await expect(handle).toHaveCSS('opacity', '1')
    // The open add field stays on the same axis
    await list.getByTestId('subtask-add-open').click()
    expect(await x(list.locator('.subtask-row--add .subtask-row__plus'))).toBeCloseTo(tabs.x, 0)
  })

  test('all ticked: the sheet asks whether the task is done; nothing completes by itself; the button marks it done', async ({ context, page }) => {
    await seedLocalBoard(context, withRows())
    const list = await openChecklist(page)
    const question = list.getByTestId('subtask-all-done')
    await expect(question).toBeHidden()
    await list.getByRole('checkbox', { name: 'Gliederung skizzieren' }).click()
    await list.getByRole('checkbox', { name: 'Erste Fassung schreiben' }).click()
    await expect(question).toBeVisible()
    // It opens at the top of the tab, above the rows (#948 test round 1), and is brought into view whole
    await settleAnimations(page)
    await expect(question).toBeInViewport({ ratio: 1 })
    expect((await question.boundingBox())!.y).toBeLessThan((await list.getByTestId('subtask-row').first().boundingBox())!.y)
    await expect(question).toContainText('Alle Teilaufgaben sind erledigt. Ist die Aufgabe damit auch erledigt?')
    expect(await storedStatus(page, 'seed-open-1')).toBe(0)

    // Unticking takes the question away
    await list.getByRole('checkbox', { name: 'Ziele sammeln' }).click()
    await expect(question).toBeHidden()
    await list.getByRole('checkbox', { name: 'Ziele sammeln' }).click()
    await question.getByRole('button', { name: 'Als erledigt markieren' }).click()
    await expect.poll(() => storedStatus(page, 'seed-open-1')).toBe(3)
    await expect(question).toBeHidden()
    // A done task keeps its list as it is
    expect(await storedRows(page, 'seed-open-1')).toEqual(ROWS.map((row) => [row.title, true]))
  })

  test('leaving the add field keeps what was typed as a row and closes the field; an empty field adds nothing (#948 D6)', async ({ context, page }) => {
    await seedLocalBoard(context, withRows())
    const list = await openChecklist(page)
    await list.getByRole('button', { name: 'Teilaufgabe hinzufügen' }).click()
    const add = list.getByRole('textbox', { name: 'Teilaufgabe hinzufügen' })
    await add.fill('Quellen prüfen')
    // Leaving the field (Tab to the next control) is not a discard: the draft becomes a row
    await add.press('Tab')
    await expect(add).toHaveCount(0)
    await expect.poll(() => titles(list)).toEqual(['Ziele sammeln', 'Gliederung skizzieren', 'Erste Fassung schreiben', 'Quellen prüfen'])
    await expect.poll(() => storedRows(page, 'seed-open-1').then((rows) => rows.at(-1))).toEqual(['Quellen prüfen', false])

    await list.getByRole('button', { name: 'Teilaufgabe hinzufügen' }).click()
    await expect(add).toBeFocused()
    await add.press('Tab')
    await expect(add).toHaveCount(0)
    await expect.poll(() => storedRows(page, 'seed-open-1').then((rows) => rows.length)).toBe(4)
  })

  test('the unchecked box outline holds 3:1 on the white sheet (WCAG 1.4.11, #1057)', async ({ context, page }) => {
    await seedLocalBoard(context, withRows())
    const list = await openChecklist(page, 'seed-open-1')
    const box = list.getByRole('checkbox', { checked: false }).first()
    const ratio = await box.evaluate((el) => {
      // Resolve any CSS colour to sRGB through a canvas pixel, then the WCAG ratio against the white sheet
      const toRgb = (css: string) => {
        const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
        ctx.fillStyle = '#fff'
        ctx.fillStyle = css
        ctx.fillRect(0, 0, 1, 1)
        return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3)
      }
      const lum = ([r, g, b]: number[]) => [r, g, b].map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }).reduce((a, c, i) => a + c * [0.2126, 0.7152, 0.0722][i]!, 0)
      const ring = getComputedStyle(el).getPropertyValue('--tw-ring-color').trim()
      const probe = document.createElement('i')
      probe.style.color = ring
      document.body.append(probe)
      const resolved = getComputedStyle(probe).color
      probe.remove()
      const [a, b] = [lum(toRgb(resolved)), lum([255, 255, 255])]
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
    })
    expect(ratio).toBeGreaterThanOrEqual(3)
  })

  test('the open add field shows the focus ring and the muted fill; the resting row has none (#1059)', async ({ context, page }) => {
    await seedLocalBoard(context, withRows())
    const list = await openChecklist(page, 'seed-open-1')
    const cta = list.getByRole('button', { name: 'Teilaufgabe hinzufügen' })
    await cta.click()
    const add = list.getByRole('textbox', { name: 'Teilaufgabe hinzufügen' })
    await expect(add).toBeFocused()
    expect(await ringOf(add)).toEqual(await expectedRing(page))
    await expect(add).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    // Enter adds a row and the field stays focused, so it still shows the ring
    await add.fill('Ein Schritt')
    await add.press('Enter')
    await expect(add).toBeFocused()
    expect(await ringOf(add)).toEqual(await expectedRing(page))
  })

  test('a reload keeps the list as it was left', async ({ context, page }) => {
    await seedLocalBoard(context, withRows(), {}, undefined, { once: true })
    const list = await openChecklist(page)
    await list.getByRole('checkbox', { name: 'Gliederung skizzieren' }).click()
    // Under a list the add row is one quiet row that opens the field in its place
    await list.getByRole('button', { name: 'Teilaufgabe hinzufügen' }).click()
    const add = list.getByRole('textbox', { name: 'Teilaufgabe hinzufügen' })
    await expect(add).toBeFocused()
    await add.fill('Abgeben')
    await add.press('Enter')
    await expect.poll(() => storedRows(page, 'seed-open-1').then((rows) => rows.length)).toBe(4)

    await page.reload()
    await page.getByRole('tab', { name: /^Teilaufgaben/ }).click()
    await expect.poll(() => titles(page.getByTestId('subtask-checklist'))).toEqual(['Ziele sammeln', 'Gliederung skizzieren', 'Erste Fassung schreiben', 'Abgeben'])
    await expect(page.getByRole('checkbox', { name: 'Gliederung skizzieren' })).toBeChecked()
    await expect(page.getByTestId('subtask-tab-count')).toContainText('2/4')
  })

  test('a task of a source without sub tasks (Notion) has no tab; the Local task beside it has', async ({ context, page }) => {
    await seedMixedBoard(context)
    await page.goto('/tasks/page-1')
    await expect(page.getByRole('tab', { name: /^Notiz/ })).toBeVisible()
    await expect(page.getByRole('tab', { name: /^Teilaufgaben/ })).toHaveCount(0)
    await page.goto('/tasks/local-open-1')
    await expect(page.getByRole('tab', { name: /^Teilaufgaben/ })).toBeVisible()
  })
})

test.describe('the next step on the board card', () => {
  test('the card shows the first open sub task and the count; a card without sub tasks and a done card show none', async ({ context, page }) => {
    const done = SEED_TASKS.find((task) => task.status === 3)!
    await seedLocalBoard(context, withRows().map((task) => (task.id === done.id ? { ...task, subtasks: [{ id: 'd1', title: 'Offen geblieben', done: false }] } : task)))
    await page.goto('/tasks')
    const step = card(page, 'Konzept ausarbeiten').getByTestId('task-next-step')
    await expect(step.getByTestId('task-next-step-title')).toHaveText('Gliederung skizzieren')
    await expect(step.getByTestId('task-next-step-count')).toContainText('1/3')
    await expect(step.getByTestId('task-next-step-count')).toContainText('1 von 3 Teilaufgaben erledigt')
    await expect(card(page, 'Dokumentation lesen').getByTestId('task-next-step')).toHaveCount(0)
    await expect(card(page, done.title).getByTestId('task-next-step')).toHaveCount(0)
  })

  test('the tick on the card ticks the sub task off: no sheet opens, no drag starts, the next one shows; the last tick leaves "Alle Teilaufgaben erledigt"', async ({ context, page }) => {
    await seedLocalBoard(context, withRows())
    await page.goto('/tasks')
    const task = card(page, 'Konzept ausarbeiten')
    const tick = task.getByTestId('task-next-step-tick')
    await task.getByRole('button', { name: '„Gliederung skizzieren“ abhaken' }).click()
    await stepSettled(task)
    await expect(task.getByTestId('task-next-step-title')).toHaveText('Erste Fassung schreiben')
    await expect(task.getByTestId('task-next-step-count')).toContainText('2/3')
    await expect(page).toHaveURL(/\/tasks$/)
    await expect(page.getByRole('dialog')).toHaveCount(0)

    // A press on the tick that moves is no drag of the card; released on the tick again it is the tick
    const at = await center(tick)
    await page.mouse.move(at.x, at.y)
    await page.mouse.down()
    await page.mouse.move(at.x + 14, at.y + 14, { steps: 4 })
    await expect(page.locator('.board.dragging')).toHaveCount(0)
    await page.mouse.move(at.x, at.y, { steps: 2 })
    await page.mouse.up()
    // The last tick keeps the line: it says that every sub task is done, with the count (#948 test round 1)
    await expect(task.getByTestId('task-next-step-all-done')).toHaveText('Alle Teilaufgaben erledigt')
    await expect(task.getByTestId('task-next-step-tick')).toHaveCount(0)
    await expect(task.getByTestId('task-next-step-count')).toContainText('3/3')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect.poll(() => storedRows(page, 'seed-open-1')).toEqual([['Ziele sammeln', true], ['Gliederung skizzieren', true], ['Erste Fassung schreiben', true]])
    // Nothing completes by itself: the task stays in Offen
    expect(await storedStatus(page, 'seed-open-1')).toBe(0)
  })

  test('the keyboard reaches the tick on the card; Enter on it ticks and does not open the sheet', async ({ context, page }) => {
    await seedLocalBoard(context, withRows())
    await page.goto('/tasks')
    const task = card(page, 'Konzept ausarbeiten')
    await task.getByTestId('task-next-step-tick').focus()
    await page.keyboard.press('Enter')
    await stepSettled(task)
    await expect(task.getByTestId('task-next-step-title')).toHaveText('Erste Fassung schreiben')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page).toHaveURL(/\/tasks$/)
    // The next step's button has the focus the ticked one had; after the last tick the card takes it
    await expect(task.getByRole('button', { name: '„Erste Fassung schreiben“ abhaken' })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(task.getByTestId('task-next-step-all-done')).toBeVisible()
    await expect.poll(() => page.evaluate(() => document.activeElement?.querySelector('[data-task-id="seed-open-1"]') !== null || document.activeElement?.getAttribute('data-task-id') === 'seed-open-1')).toBe(true)
  })

  test('a tick is acknowledged first: checked and struck through for a moment, a second press does nothing, then the next one slides in', async ({ context, page }) => {
    await seedLocalBoard(context, withRows())
    await page.goto('/tasks')
    const task = card(page, 'Konzept ausarbeiten')
    const tick = task.getByRole('button', { name: '„Gliederung skizzieren“ abhaken' })
    // Count, frame by frame, the lines that slide at once (the ticked one out, the next one in)
    await page.evaluate(() => {
      const probe = window as unknown as { slideMax: number }
      probe.slideMax = 0
      const sample = () => {
        probe.slideMax = Math.max(probe.slideMax, document.querySelectorAll('.task-next-step-slide-enter-active, .task-next-step-slide-leave-active').length)
        requestAnimationFrame(sample)
      }
      sample()
    })
    await tick.click()
    // The press writes at once; the line holds the ticked step, struck through, the count counts it
    const held = task.locator('[data-acknowledged]')
    await expect(held.getByTestId('task-next-step-title')).toHaveText('Gliederung skizzieren')
    // A second press during the hold ticks nothing else. Pressed inside the page, in one task with the check that the
    // hold is still on: a Playwright click waits for actionability and, on a slow runner, lands after the hold on the next step's button (#1067)
    expect(await page.evaluate(() => {
      const line = document.querySelector('.board .task [data-acknowledged]')
      const button = line?.querySelector<HTMLElement>('[data-testid="task-next-step-tick"]')
      button?.click()
      return button !== null && button !== undefined
    })).toBe(true)
    await expect(held.getByTestId('task-next-step-title')).toHaveCSS('text-decoration-line', 'line-through')
    await expect(task.getByTestId('task-next-step-count')).toContainText('2/3')
    await expect.poll(() => storedRows(page, 'seed-open-1')).toEqual([['Ziele sammeln', true], ['Gliederung skizzieren', true], ['Erste Fassung schreiben', false]])
    // The next step slides in from the right while the ticked one slides out to the left
    await expect(held).toHaveCount(0)
    expect(await page.evaluate(() => (window as unknown as { slideMax: number }).slideMax)).toBe(2)
    await expect(task.getByTestId('task-next-step-title')).toHaveCount(1)
    await expect(task.getByTestId('task-next-step-title')).toHaveText('Erste Fassung schreiben')
    expect(await storedRows(page, 'seed-open-1')).toEqual([['Ziele sammeln', true], ['Gliederung skizzieren', true], ['Erste Fassung schreiben', false]])
  })

  test('reduced motion: the tick is still acknowledged, the swap is plain', async ({ context, page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await seedLocalBoard(context, withRows())
    await page.goto('/tasks')
    const task = card(page, 'Konzept ausarbeiten')
    await task.getByRole('button', { name: '„Gliederung skizzieren“ abhaken' }).click()
    await expect(task.locator('[data-acknowledged]')).toHaveCount(1)
    await expect(task.locator('[data-acknowledged]')).toHaveCount(0)
    // No slide: there is never a second line beside the new one
    expect(await task.getByTestId('task-next-step-title').count()).toBe(1)
    await expect(task.getByTestId('task-next-step-title')).toHaveText('Erste Fassung schreiben')
  })

  test('a long task title and a long sub task title keep the card at its height', async ({ context, page }) => {
    const long = SEED_TASKS.map((task) => (task.id === 'seed-open-2' ? { ...task, title: LONG_TITLE, subtasks: [{ id: 'l1', title: LONG_TITLE, done: false }] } : task))
    await seedLocalBoard(context, long)
    await page.goto('/tasks')
    const plain = (await card(page, 'Konzept ausarbeiten').boundingBox())!
    const tall = page.locator('.board .task').filter({ has: page.getByTestId('task-next-step') })
    const box = (await tall.boundingBox())!
    expect(box.height).toBe(plain.height)
    // The line stays inside the card and its title is cut, the count stays whole
    const count = (await tall.getByTestId('task-next-step-count').boundingBox())!
    expect(count.x + count.width).toBeLessThanOrEqual(box.x + box.width)
    await expect(tall.getByTestId('task-next-step-count')).toContainText('0/1')
  })
})

test.describe('at 390px', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test('the sheet: the tab row fits without sideways scroll, every control of the checklist has a 44px hit area, handle and delete are always shown', async ({ context, page }) => {
    await seedLocalBoard(context, withRows([...ROWS, { id: 'sub-4', title: LONG_TITLE, done: false }]))
    const list = await openChecklist(page)
    const tablist = page.getByTestId('task-detail-tabs').getByRole('tablist')
    // Every tab lies inside the row: nothing is cut or pushed out to the side
    const row = (await tablist.boundingBox())!
    for (const tab of await tablist.getByRole('tab').all()) {
      const box = (await tab.boundingBox())!
      expect(box.x).toBeGreaterThanOrEqual(row.x)
      expect(box.x + box.width).toBeLessThanOrEqual(row.x + row.width + 0.5)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await expect(list.getByTestId('subtask-handle').first()).toHaveCSS('opacity', '1')
    await expect(list.getByTestId('subtask-delete').first()).toHaveCSS('opacity', '1')
    // The handle stays in the row's flow on a phone (#1251): inside the list, in front of the checkbox
    const handleBox = (await list.getByTestId('subtask-handle').first().boundingBox())!
    expect(handleBox.x).toBeGreaterThanOrEqual((await list.boundingBox())!.x - 0.5)
    expect(handleBox.x + handleBox.width).toBeLessThanOrEqual((await list.getByTestId('subtask-check').first().boundingBox())!.x + 0.5)
    for (const row of await list.getByTestId('subtask-row').all()) {
      expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(PHONE_FLOOR)
    }
    // `scroll`: the drawer is capped at 85dvh and its body scrolls, so the add row can sit at the fold, cut by the drawer's edge (28.7 px of a
    // 44 px box on a loaded CI runner, #1357); the helper measures each control whole after scrolling it into view
    expect(await undersizedControls(page, { within: '[data-testid="task-detail-tabs"]', scroll: true })).toEqual([])

    // All ticked: the question and its button, measured too
    for (const box of await list.getByRole('checkbox').all()) {
      if (!(await box.isChecked())) await box.click()
    }
    // The question has opened and is brought into view whole (it opens at the top of the tab)
    await settleAnimations(page)
    await expect(list.getByTestId('subtask-all-done')).toBeInViewport({ ratio: 1 })
    expect(await undersizedControls(page, { within: '[data-testid="subtask-checklist"]', scroll: true })).toEqual([])
  })

  test('the undo toast over the drawer: whole inside the window, by role inside the drawer, a tap on its action undoes and the drawer stays (#991)', async ({ context, page }) => {
    await seedLocalBoard(context, withRows())
    const list = await openChecklist(page)
    const drawer = page.getByRole('dialog')
    await list.getByRole('button', { name: '„Gliederung skizzieren“ löschen' }).click()
    const undo = drawer.getByRole('button', { name: 'Rückgängig' })
    await expect(undo).toBeVisible()
    await settleAnimations(page)
    await expect(drawer.getByText('Teilaufgabe gelöscht')).toBeInViewport({ ratio: 1 })
    // A downward drag on the toast does not drag the drawer (vaul): the drawer stays open
    const box = (await drawer.getByText('Teilaufgabe gelöscht').boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    for (let step = 1; step <= 10; step++) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + step * 30)
    await page.mouse.up()
    await settleAnimations(page)
    await expect(drawer).toBeVisible()
    await expect(page).toHaveURL(/\/tasks\/seed-open-1/)

    await undo.tap()
    await expect.poll(() => titles(list)).toEqual(['Ziele sammeln', 'Gliederung skizzieren', 'Erste Fassung schreiben'])
    await expect(drawer).toBeVisible()
  })

  test('the card: the tick has a 44px hit area and a tap on it ticks without opening the sheet', async ({ context, page }) => {
    // Jetzt is the page the phone board opens on
    const tasks = SEED_TASKS.map((task) => (task.status === 1 ? { ...task, subtasks: ROWS } : task))
    const now = tasks.find((task) => task.status === 1)!
    await seedLocalBoard(context, tasks)
    await page.goto('/tasks')
    const task = card(page, now.title)
    const tick = task.getByTestId('task-next-step-tick')
    await expect(tick).toBeVisible()
    expect(await undersizedControls(page, { within: '.board .task' })).toEqual([])
    await tick.tap()
    await stepSettled(task)
    await expect(task.getByTestId('task-next-step-title')).toHaveText('Erste Fassung schreiben')
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })
})

/**
 * Notion sub-items (#949): the stub's `subitems` session has Notion's sub-item relation and a parent ("Präsentation
 * vorbereiten") with three sub-items, one of them with a sub-item of its own. While the choice is open the parent's card
 * says so and its tab asks; the yes turns them into its checklist (the cards leave), a tick writes the page's status,
 * and the next fetch brings the same list back; the no keeps the cards and the question does not come back.
 */
test.describe('Notion sub-items as sub tasks (#949)', () => {
  const subItemsToken = () => `notion_test_stub:subitems:${crypto.randomUUID()}`
  const card = (page: Page, id: string) => page.locator(`[data-task-id="${id}"]`).first()
  /** The toast's own title: Nuxt UI 4.13 (reka-ui 2.11) keeps a visually hidden live-region copy of every toast's text in the page */
  const toastTitle = (page: Page, text: string) => page.locator('[data-slot="viewport"] [data-slot="title"]', { hasText: text })

  /** The status the stub holds for a page now. */
  const stubStatus = (page: Page, pageId: string) => page.evaluate(async (id) => {
    const token = JSON.parse(localStorage.getItem('notionConfig') ?? '{}').config.token as string
    const response = await fetch('/api/notion/query-data-source', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ dataSourceId: 'ds-123' }) })
    const { results } = await response.json() as { results: { id: string, properties: { Status?: { select?: { name?: string } } } }[] }
    return results.find((entry) => entry.id === id)?.properties.Status?.select?.name
  }, pageId)

  test('yes: the sub-items become the checklist, their cards leave, a tick reaches Notion, a fetch keeps the list', async ({ page, context }) => {
    await seedMixedBoard(context, undefined, { notionConfig: { token: subItemsToken() }, once: true })
    await page.goto('/tasks')
    await expect(card(page, 'sub-parent-1').getByTestId('task-sub-item-hint')).toHaveText('3 Unterelemente in Notion')
    await expect(card(page, 'sub-child-1')).toBeVisible()

    await page.goto('/tasks/sub-parent-1')
    await expect(page.getByTestId('notion-sub-items-dot')).toBeAttached()
    await page.getByRole('tab', { name: /^Teilaufgaben/ }).click()
    const question = page.getByTestId('notion-sub-items-question')
    await expect(question.getByTestId('notion-sub-items-leaving')).toContainText('Folien gliedern (Offen)')
    await expect(question.getByTestId('notion-sub-items-preview')).toContainText('erledigt')
    await question.getByTestId('notion-sub-items-yes').click()

    const rows = page.getByTestId('subtask-rows')
    await expect(rows.getByRole('listitem')).toHaveText([/Folien gliedern/, /Zahlen prüfen/, /Probelauf/])
    await expect(toastTitle(page, 'Unterelemente sind jetzt Teilaufgaben.')).toBeVisible()
    await rows.getByRole('checkbox').first().click()
    await expect.poll(() => stubStatus(page, 'sub-child-1')).toBe('Done')

    await page.keyboard.press('Escape')
    await expect(card(page, 'sub-child-1')).toHaveCount(0)
    // The sub-item of a sub-item stays a task of its own (D2)
    await expect(card(page, 'sub-grandchild-1')).toBeVisible()

    await page.reload()
    await expect(card(page, 'sub-parent-1').getByTestId('task-next-step')).toBeVisible()
    await expect(card(page, 'sub-child-1')).toHaveCount(0)
    await page.goto('/tasks/sub-parent-1')
    await page.getByRole('tab', { name: /^Teilaufgaben/ }).click()
    await expect(page.getByTestId('subtask-rows').getByRole('listitem')).toHaveCount(3)
  })

  test('settings, Eigenschaften: "Speichern" follows any changed field (#1021); saving "Teilaufgaben" converts as the yes', async ({ page, context }) => {
    await seedMixedBoard(context, undefined, { notionConfig: { token: subItemsToken() }, once: true })
    await page.goto('/tasks')
    await expect(card(page, 'sub-parent-1').getByTestId('task-sub-item-hint')).toBeVisible()
    await page.goto('/settings/notion')
    await page.getByRole('tab', { name: 'Eigenschaften', exact: true }).click()
    const save = page.getByRole('button', { name: 'Speichern' })
    await expect(save).toBeDisabled()

    // Any mapped field, not only "Teilaufgaben": a change enables it, setting it back disables it again
    const timeBox = page.getByRole('combobox', { name: 'Timebox', exact: true })
    await timeBox.click()
    await page.getByRole('option', { name: 'Aufwand' }).click()
    await expect(save).toBeEnabled()
    await timeBox.click()
    await page.getByRole('option', { name: 'Timebox' }).click()
    await expect(save).toBeDisabled()
    // Disabled, it is out of the tab order (a native disabled button); enabled, the keyboard presses it (below)
    await expect(save).toHaveAttribute('disabled', '')

    const subtasks = page.getByRole('combobox', { name: 'Teilaufgaben' })
    await subtasks.click()
    await page.getByRole('option', { name: 'Sub-item' }).click()
    await expect(page.getByTestId('notion-mapping-subtasks-consequence').getByRole('listitem')).toHaveCount(3)
    await expect(save).toBeEnabled()
    await save.focus()
    await page.keyboard.press('Enter')
    await expect(save).toBeDisabled()

    await page.reload()
    await page.getByRole('tab', { name: 'Eigenschaften', exact: true }).click()
    await expect(page.getByRole('combobox', { name: 'Teilaufgaben' })).toHaveText(/Sub-item/)
    await expect(page.getByRole('button', { name: 'Speichern' })).toBeDisabled()
    await page.goto('/tasks')
    await expect(card(page, 'sub-child-1')).toHaveCount(0)
    await expect(card(page, 'sub-parent-1').getByTestId('task-next-step')).toBeVisible()
  })

  test('settings: a self relation picked by hand names its leaving cards before "Speichern", and those are the cards that leave (#1061)', async ({ page, context }) => {
    await seedMixedBoard(context, undefined, { notionConfig: { token: subItemsToken() }, once: true })
    await page.goto('/tasks')
    await expect(card(page, 'sub-parent-1').getByTestId('task-sub-item-hint')).toBeVisible()
    await page.goto('/settings/notion')
    await page.getByRole('tab', { name: 'Eigenschaften', exact: true }).click()

    // "Schritte" is a second self relation, not the one the fetch found: under it the grandchild lists the parent, so
    // the parent (a card in Offen) becomes the grandchild's row; the list names it before anything is saved
    await page.getByRole('combobox', { name: 'Teilaufgaben' }).click()
    await page.getByRole('option', { name: 'Schritte' }).click()
    const leaving = page.getByTestId('notion-mapping-subtasks-consequence').getByRole('listitem')
    await expect(leaving).toHaveCount(1)
    await expect(leaving).toHaveText('Präsentation vorbereiten (Offen)')

    await page.getByRole('button', { name: 'Speichern' }).click()
    await expect(page.getByRole('button', { name: 'Speichern' })).toBeDisabled()
    await page.goto('/tasks')
    // The named card is the one that leaves; the found relation's sub-items stay cards under this choice
    await expect(card(page, 'sub-grandchild-1')).toBeVisible()
    await expect(card(page, 'sub-parent-1')).toHaveCount(0)
    await expect(card(page, 'sub-child-1')).toBeVisible()
  })

  test('no: the cards stay, the line, the dot and the tab go, and the question does not come back', async ({ page, context }) => {
    await seedMixedBoard(context, undefined, { notionConfig: { token: subItemsToken() }, once: true })
    await page.goto('/tasks')
    await expect(card(page, 'sub-parent-1').getByTestId('task-sub-item-hint')).toBeVisible()
    await page.goto('/tasks/sub-parent-1')
    await page.getByRole('tab', { name: /^Teilaufgaben/ }).click()
    await page.getByTestId('notion-sub-items-no').click()
    await expect(page.getByRole('tab', { name: /^Teilaufgaben/ })).toHaveCount(0)
    await expect(toastTitle(page, 'Unterelemente bleiben Karten.')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(card(page, 'sub-child-1')).toBeVisible()
    await page.reload()
    await expect(card(page, 'sub-child-1')).toBeVisible()
    await expect(page.getByTestId('task-sub-item-hint')).toHaveCount(0)
  })
})
