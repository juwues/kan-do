import type { Locator, Page } from '@playwright/test'

/**
 * #1129: on desktop with a pointer the cards on "Alle" have no plan arrows; the two planning moves are the drag or the card
 * menu. These helpers open a card's menu by right-click and pick the move. A phone keeps the pick arrow
 * (`not-planned-pick`) in the corner of a "Alle Aufgaben" card.
 */
async function menuMove(page: Page, card: Locator, name: string): Promise<void> {
  await card.locator('.task').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name, exact: true }).click()
}

/** "Für heute einplanen" from the card menu of a card under "Alle Aufgaben" (its `[data-not-planned-id]` item) */
export const planByMenu = (page: Page, card: Locator): Promise<void> => menuMove(page, card, 'Für heute einplanen')

/** "Nicht für heute planen" from the card menu of an Offen or Wartet card (its `.task-wrapper`) */
export const notTodayByMenu = (page: Page, card: Locator): Promise<void> => menuMove(page, card, 'Nicht für heute planen')

/**
 * The keyboard path: Shift+F10 on the focused card box opens its menu, the arrow keys reach the item and Enter takes it.
 * `focusTarget` is the element that holds focus for the card (`.not-planned__card` or the `.task-wrapper`).
 */
export async function moveByMenuKeys(page: Page, focusTarget: Locator, name: string): Promise<void> {
  await focusTarget.focus()
  await page.keyboard.press('Shift+F10')
  const item = page.getByRole('menuitem', { name, exact: true })
  await item.waitFor()
  for (let i = 0; i < 8 && !(await item.evaluate(el => el === document.activeElement)); i++) await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
}
