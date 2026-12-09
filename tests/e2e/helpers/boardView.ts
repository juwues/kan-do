/**
 * @module boardView
 * @description E2E helpers for the board's view panel (#1131): the sliders icon beside ⋯ opens one panel (portalled to
 * <body>) with Filtern, Anzeigen and the link of Heute and Alle; a filter shows the pill above the columns. Helpers wait
 * on the panel, never on a guessed duration.
 */

import { expect, type Locator, type Page } from '@playwright/test'

/** The sliders icon in the app bar ("Ansicht", or "Ansicht, angepasst" while the place is not the plain view). */
export const viewTrigger = (page: Page): Locator => page.getByTestId('view-trigger')

/** The panel behind the sliders icon. */
export const viewPanel = (page: Page): Locator => page.getByTestId('view-panel')

/** Opens the panel (no-op when it is open) and waits until it is shown. */
export async function openView(page: Page): Promise<Locator> {
  const panel = viewPanel(page)
  if (!(await panel.isVisible())) await viewTrigger(page).click()
  await expect(panel).toBeVisible()
  return panel
}

/** Closes the panel with Escape (focus returns to the trigger) and waits until it is gone. */
export async function closeView(page: Page): Promise<void> {
  if (!(await viewPanel(page).isVisible())) return
  await page.keyboard.press('Escape')
  await expect(viewPanel(page)).toBeHidden()
}

/** Toggles one topic filter of the place that shows (chips, or the sub page from 7 topics) and closes the panel. */
export async function pickTopic(page: Page, topic: string): Promise<void> {
  const panel = await openView(page)
  const chips = panel.getByTestId('view-topic-chip')
  if (await chips.count() > 0) {
    await chips.filter({ hasText: topic }).click()
  } else {
    await panel.getByTestId('view-topic-row').click()
    await panel.getByTestId('view-topic-check').filter({ hasText: topic }).click()
  }
  await closeView(page)
}

/** Picks what the lanes of the place that shows split by and closes the panel. */
export async function pickLanes(page: Page, key: 'off' | 'topic' | 'priority' | 'activity' | 'source'): Promise<void> {
  const panel = await openView(page)
  await panel.getByTestId(`view-lane-${key}`).click()
  await closeView(page)
}

/** Turns "Karten stapeln" of the place that shows on or off (the first stack key when none is set) and closes the panel. */
export async function toggleStacking(page: Page): Promise<void> {
  const panel = await openView(page)
  await panel.getByTestId('view-stack').click()
  await closeView(page)
}

/** The pill's text ("Gefiltert nach …, n ausgeblendet") */
export const filterPillText = (page: Page): Locator => page.getByTestId('focus-pill-text')

/** Removes every filter of the place through the pill's ✕ and waits until the pill is gone. */
export async function clearFilters(page: Page): Promise<void> {
  await page.getByTestId('focus-end').click()
  await expect(page.getByTestId('focus-bar')).toHaveCount(0)
}
