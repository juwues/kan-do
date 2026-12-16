import { test, expect, type Page } from './helpers/test'
import { seedLocalBoard, SEED_TASKS } from './helpers/seed'
import { installTauriStub } from './helpers/tauriStub'
import { finger, showColumnPage, activeColumnPage } from './helpers/dnd'
import { dwell, flushFrames } from './helpers/settle'

/**
 * The tap menu (#1267, replaces the corner menu button of #296): on a phone a touch tap on a card opens a reduced card
 * menu at the tap point instead of the sheet (one move per other column, the planning command, "Details öffnen",
 * "Löschen"); a press-and-hold only drags, a swipe only changes the page, a tap beside the open menu only closes it.
 * On a mouse desktop a click opens the sheet and right-click the full menu, whose highlighted row is no longer white.
 */

const OPEN = SEED_TASKS.find(t => t.id === 'seed-open-1')!
const OTHER = SEED_TASKS.find(t => t.id === 'seed-open-2')!
const PROGRESS = SEED_TASKS.find(t => t.status === 1)!
const DONE = SEED_TASKS.find(t => t.status === 3)!
const card = (page: Page, id: string) => page.locator(`.task-wrapper[data-task-id="${id}"]`)
const face = (page: Page, id: string) => card(page, id).locator('.task')
const menu = (page: Page) => page.getByRole('menu')
const items = (page: Page) => menu(page).getByRole('menuitem')
const sheet = (page: Page) => page.getByRole('dialog')

test.describe('phone (390px, touch)', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })

  test.beforeEach(async ({ context, page }) => {
    await seedLocalBoard(context)
    await page.goto('/tasks')
    await showColumnPage(page, 0) // the board opens on Jetzt while a task runs there
    await expect(card(page, OPEN.id)).toBeVisible()
  })

  test('no card has a menu button; the title uses the width', async ({ page }) => {
    await expect(page.getByTestId('task-menu-button')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Aktionen für diese Aufgabe' })).toHaveCount(0)
    const room = await card(page, OPEN.id).locator('.task-title-text').evaluate(el => parseFloat(getComputedStyle(el).paddingRight))
    expect(room).toBeLessThan(30)
  })

  test('a tap on an Offen card opens the reduced menu at the tap point, inside the viewport; no sheet, no drag', async ({ page }) => {
    const box = (await face(page, OPEN.id).boundingBox())!
    await page.touchscreen.tap(box.x + 60, box.y + box.height / 2)
    await expect(menu(page)).toBeVisible()
    await expect(items(page)).toHaveText([
      'Verschieben in „Jetzt“',
      'Verschieben in „Wartet“',
      'Verschieben in „Erledigt“',
      'Nicht für heute planen',
      'Details öffnen',
      'Löschen',
    ])
    // three groups, divided by a line: the moves and the planning command, the details, the delete
    await expect(menu(page).locator('[data-slot="group"]')).toHaveCount(3)
    await expect(menu(page).locator('[data-slot="group"]').nth(1).getByRole('menuitem')).toHaveText(['Details öffnen'])
    const m = (await menu(page).boundingBox())!
    expect(m.x).toBeGreaterThanOrEqual(0)
    expect(m.x + m.width).toBeLessThanOrEqual(390)
    expect(m.y + m.height).toBeLessThanOrEqual(844)
    expect(m.y).toBeGreaterThanOrEqual(box.y + box.height / 2 - 1) // at the tap point, not at the card's corner
    expect(page.url()).not.toContain(`/tasks/${OPEN.id}`)
    await expect(sheet(page)).toHaveCount(0)
    await expect(page.locator('.board.dragging')).toHaveCount(0)
    // the tapped card keeps its pressed tone while its menu is open, its neighbour does not
    const bg = (id: string) => face(page, id).evaluate(el => getComputedStyle(el).backgroundColor)
    const pressed = await page.evaluate(() => { const probe = document.createElement('i'); probe.style.background = 'var(--task-card-hover-bg)'; document.body.append(probe); const out = getComputedStyle(probe).backgroundColor; probe.remove(); return out })
    await expect.poll(() => bg(OPEN.id)).toBe(pressed)
    expect(await bg(OTHER.id)).not.toBe(pressed)
    await page.keyboard.press('Escape')
    await expect(menu(page)).toHaveCount(0)
    await expect.poll(() => bg(OPEN.id)).not.toBe(pressed)
  })

  // #1298: an open menu keeps its list; only an open picks it (a touch screen with a pointer: iPad)
  test('a right-click while the tap menu is open leaves its items as they are', async ({ page }) => {
    const box = (await face(page, OPEN.id).boundingBox())!
    await page.touchscreen.tap(box.x + 60, box.y + box.height / 2)
    await expect(menu(page)).toBeVisible()
    await expect(items(page)).toHaveCount(6)
    // a real right-click on the card itself: a contextmenu event the wrapper sees while the menu is open
    await face(page, OPEN.id).evaluate((el, at) => {
      el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: at.x, clientY: at.y }))
    }, { x: box.x + 60, y: box.y + box.height / 2 })
    await expect(menu(page).getByRole('menuitem', { name: 'Jetzt starten' })).toHaveCount(0)
    await expect(items(page)).toHaveCount(6)
  })

  test('a Jetzt card offers the other columns and no planning command; an Erledigt card neither', async ({ page }) => {
    await showColumnPage(page, 1)
    await face(page, PROGRESS.id).tap()
    await expect(items(page)).toHaveText(['Verschieben in „Offen“', 'Verschieben in „Wartet“', 'Verschieben in „Erledigt“', 'Details öffnen', 'Löschen'])
    await page.keyboard.press('Escape')
    await expect(menu(page)).toHaveCount(0)
    await showColumnPage(page, 2)
    // a tap in the middle of the screen: the menu shifts inside the viewport, its longest label whole
    await face(page, DONE.id).tap()
    // Jetzt is full and a done task does not swap into it: the move stays, disabled, with the reason
    await expect(items(page)).toHaveText(['Verschieben in „Offen“', 'Verschieben in „Jetzt“ (max. erreicht)', 'Verschieben in „Wartet“', 'Details öffnen', 'Löschen'])
    await expect(items(page).nth(1)).toHaveAttribute('data-disabled', '')
    const m = (await menu(page).boundingBox())!
    expect(m.x).toBeGreaterThanOrEqual(0)
    expect(m.x + m.width).toBeLessThanOrEqual(390)
  })

  test('a move item moves the card; the menu closes', async ({ page }) => {
    await face(page, OPEN.id).tap()
    await items(page).filter({ hasText: 'Verschieben in „Erledigt“' }).tap()
    await expect(menu(page)).toHaveCount(0)
    await expect(page.locator('#column-done-list').locator(`.task-wrapper[data-task-id="${OPEN.id}"]`)).toHaveCount(1)
  })

  test('"Details öffnen" opens the sheet; closing it returns to the board', async ({ page }) => {
    await face(page, OPEN.id).tap()
    await items(page).filter({ hasText: 'Details öffnen' }).tap()
    await expect(page).toHaveURL(new RegExp(`/tasks/${OPEN.id}$`))
    await expect(sheet(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page).toHaveURL(/\/tasks$/)
  })

  test('"Löschen" deletes the card and leaves the undo gap', async ({ page }) => {
    await face(page, OPEN.id).tap()
    await items(page).filter({ hasText: 'Löschen' }).tap()
    await expect(card(page, OPEN.id)).toHaveCount(0)
    await expect(page.locator('#column-open-list .task-gap').getByRole('button', { name: /Rückgängig/ })).toBeVisible()
  })

  test('a tap beside the open menu only closes it: no sheet, no second menu; the next tap opens the menu (#326)', async ({ page }) => {
    await face(page, OPEN.id).tap()
    await expect(menu(page)).toBeVisible()
    // a raw touch at the other card: the menu's overlay sits on top, which is the point
    const at = (await card(page, OTHER.id).locator('.task-title-text').boundingBox())!
    await page.touchscreen.tap(at.x + 20, at.y + at.height / 2)
    await expect(menu(page)).toHaveCount(0)
    await flushFrames(page)
    await dwell(page, 500)
    await expect(menu(page)).toHaveCount(0)
    expect(page.url()).not.toContain('/tasks/')
    await expect(sheet(page)).toHaveCount(0)
    // one-shot: the following tap opens that card's menu as usual
    await card(page, OTHER.id).locator('.task-title-text').tap()
    await expect(menu(page)).toBeVisible()
    await expect(items(page).first()).toHaveText('Verschieben in „Jetzt“')
  })

  test('a press-and-hold on the card starts a drag and opens no menu', async ({ context, page }) => {
    const touch = finger(await context.newCDPSession(page), page)
    const box = (await face(page, OPEN.id).boundingBox())!
    await touch.start(box.x + 40, box.y + box.height / 2)
    await dwell(page, 900) // past the old 750 ms hold: no menu
    await expect(menu(page)).toHaveCount(0)
    await touch.moveTo(box.x + 40, box.y + box.height / 2 + 24, 6, 20)
    await expect(page.locator('.board.dragging')).toHaveCount(1) // the hold belongs to the drag
    await expect(menu(page)).toHaveCount(0)
    await touch.end()
    await flushFrames(page)
    await expect(menu(page)).toHaveCount(0)
    expect(page.url()).not.toContain('/tasks/')
  })

  test('a horizontal swipe that starts on a card changes the page and opens no menu', async ({ context, page }) => {
    const touch = finger(await context.newCDPSession(page), page)
    const box = (await face(page, OPEN.id).boundingBox())!
    await touch.start(box.x + box.width - 20, box.y + box.height / 2)
    await touch.moveTo(box.x + 10, box.y + box.height / 2 + 6, 10)
    await touch.end()
    await expect.poll(() => activeColumnPage(page)).toBe(1)
    await flushFrames(page)
    await expect(menu(page)).toHaveCount(0)
    expect(page.url()).not.toContain('/tasks/')
  })
})

test.describe('desktop (mouse)', () => {
  test.use({ viewport: { width: 1280, height: 800 } })

  test.beforeEach(async ({ context, page }) => {
    await seedLocalBoard(context)
    await page.goto('/tasks')
    await expect(card(page, OPEN.id)).toBeVisible()
  })

  test('a click opens the sheet; there is no menu button', async ({ page }) => {
    await expect(page.getByTestId('task-menu-button')).toHaveCount(0)
    await face(page, OPEN.id).click()
    await expect(page).toHaveURL(new RegExp(`/tasks/${OPEN.id}$`))
    await expect(menu(page)).toHaveCount(0)
  })

  test('right-click opens the full menu whose highlighted row is the muted paper tone', async ({ page }) => {
    await face(page, OPEN.id).click({ button: 'right' })
    await expect(menu(page)).toBeVisible()
    await expect(menu(page).getByRole('menuitem', { name: 'Jetzt starten' })).toBeVisible()
    const item = menu(page).getByRole('menuitem', { name: 'Titel kopieren' })
    await item.hover()
    await expect(item).toHaveAttribute('data-highlighted', '')
    await expect(item).toHaveCSS('cursor', 'pointer')
    const read = (value: string) => page.evaluate((v) => { const probe = document.createElement('i'); probe.style.background = v; document.body.append(probe); const out = getComputedStyle(probe).backgroundColor; probe.remove(); return out }, value)
    const [muted, elevated] = [await read('var(--ui-bg-muted)'), await read('var(--ui-bg-elevated)')]
    // the row's background is its ::before; it fades in (transition-colors), so read it settled
    await expect.poll(() => item.evaluate(el => getComputedStyle(el, '::before').backgroundColor)).toBe(muted)
    expect(muted).not.toBe(elevated)
    const height = (await item.boundingBox())!.height
    expect(Math.round(height)).toBeGreaterThanOrEqual(40)
  })

  test('no menu row carries an icon', async ({ page }) => {
    await face(page, OPEN.id).click({ button: 'right' })
    await expect(menu(page)).toBeVisible()
    await expect(menu(page).locator('[data-slot="itemLeadingIcon"]')).toHaveCount(0)
  })
})

test.describe('phone width with a mouse', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('a mouse click opens the sheet (right-click is there)', async ({ context, page }) => {
    await seedLocalBoard(context)
    await page.goto('/tasks')
    await showColumnPage(page, 0)
    await face(page, OPEN.id).click()
    await expect(page).toHaveURL(new RegExp(`/tasks/${OPEN.id}$`))
    await expect(menu(page)).toHaveCount(0)
  })
})

// #1314: in the installed app (the Tauri stub makes `isTauri()` true, the production build makes `import.meta.dev` false) the shell
// cancels every contextmenu event for the missing browser menu; the card's own synthetic one (tap, Menu key) must still open its menu
test.describe('installed app (Tauri shell, #1314)', () => {
  test.describe('phone (390px, touch)', () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })

    test('a tap on a card opens the reduced menu, no sheet', async ({ context, page }) => {
      await seedLocalBoard(context)
      await installTauriStub(context, {})
      await page.goto('/tasks')
      await expect(page.locator('html')).toHaveAttribute('data-shell', 'desktop')
      await showColumnPage(page, 0)
      const box = (await face(page, OPEN.id).boundingBox())!
      // a finger with a press time, as the device has it (the emulated tap has none)
      const cdp = await page.context().newCDPSession(page)
      const touch = finger(cdp, page)
      await touch.start(box.x + 60, box.y + box.height / 2)
      await dwell(page, 90)
      await touch.end()
      await expect(menu(page)).toBeVisible()
      await expect(items(page)).toHaveCount(6)
      await expect(sheet(page)).toHaveCount(0)
      expect(page.url()).not.toContain(`/tasks/${OPEN.id}`)
    })
  })

  test.describe('desktop (mouse)', () => {
    test.use({ viewport: { width: 1280, height: 800 } })

    test.beforeEach(async ({ context, page }) => {
      await seedLocalBoard(context)
      await installTauriStub(context, {})
      await page.goto('/tasks')
      await expect(face(page, OPEN.id)).toBeVisible()
    })

    test('the Menu key and Shift+F10 on a focused card open the full menu', async ({ page }) => {
      await card(page, OPEN.id).focus()
      await page.keyboard.press('ContextMenu')
      await expect(menu(page)).toBeVisible()
      await expect(items(page).first()).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(menu(page)).toHaveCount(0)
      await card(page, OPEN.id).focus()
      await page.keyboard.press('Shift+F10')
      await expect(menu(page)).toBeVisible()
    })

    test('a right-click still opens the menu and the browser menu stays cancelled', async ({ page }) => {
      const cancelled = await page.evaluate(() => {
        const label = document.querySelector('.task-title-text')!
        const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
        label.dispatchEvent(event)
        return event.defaultPrevented
      })
      expect(cancelled).toBe(true)
      await page.keyboard.press('Escape')
      await face(page, OPEN.id).click({ button: 'right' })
      await expect(menu(page)).toBeVisible()
    })
  })
})
