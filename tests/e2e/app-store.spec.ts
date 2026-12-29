import { test, expect, type Page } from './helpers/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { buildBoardStore, buildTasksStore } from './helpers/seed'
import { settleAnimations } from './helpers/settle'
import { installTauriStub, stubState, type DataStubOptions } from './helpers/tauriStub'

/**
 * The Mac App Store build (ADR 025) against the stubbed IPC: its own iCloud folder with one click (settings) or one tick
 * (first run), the board another Mac already keeps there, the custom folder beside it, and no self-updater or GitHub page.
 * `APP_STORE_SHOTS_DIR=<dir>` also writes the screenshots of these surfaces at 1280 and 390.
 */

const LOCAL = '/Users/test/Library/Containers/io.github.jaylouiz.kando/Data/Documents'
const ICLOUD = '/Users/test/Library/Mobile Documents/iCloud~io~github~jaylouiz~kando/Documents'
const board = () => ({
  schemaVersion: 2,
  writtenAt: '2026-01-02T10:00:00.000Z',
  writtenBy: 'other-device',
  appVersion: '0.1.0',
  stores: { 'board-store': buildBoardStore('local'), 'tasks-store': buildTasksStore() },
})

const shotsDir = process.env.APP_STORE_SHOTS_DIR
async function shoot(page: Page, name: string) {
  if (!shotsDir) return
  mkdirSync(shotsDir, { recursive: true })
  for (const [size, width, height] of [['1280', 1280, 900], ['390', 390, 844]] as const) {
    await page.setViewportSize({ width, height })
    await settleAnimations(page)
    await page.screenshot({ path: join(shotsDir, `${name}-${size}.png`) })
  }
  await page.setViewportSize({ width: 1280, height: 900 })
}

const install = (page: Page, data: DataStubOptions) => installTauriStub(page.context(), { appStore: true, data: { folder: LOCAL, ...data } })
const moves = async (page: Page) => (await stubState(page)).calls.filter(call => call.cmd === 'data_set_location').map(call => call.args)

async function openSources(page: Page, data: DataStubOptions = {}) {
  await install(page, { envelope: board(), ...data })
  await page.goto('/settings?tab=sources')
  await expect(page.getByTestId('data-folder-path')).toBeVisible()
}

test.describe('Mac App Store build: settings', () => {
  test('one click moves the data into iCloud; the custom folder stays on offer before and after', async ({ page }) => {
    await openSources(page, { icloudFolder: ICLOUD })
    await expect(page.getByTestId('data-folder-change')).toBeVisible()
    await shoot(page, 'settings-local')
    await page.getByTestId('data-folder-icloud').click()
    await expect(page.getByTestId('data-folder-path')).toContainText('iCloud Drive / Kan-do')
    await expect(page.getByText('In iCloud gespeichert')).toBeVisible()
    await expect(page.getByText('Todoist')).toHaveCount(0)
    await expect(page.getByTestId('data-folder-icloud')).toHaveCount(0)
    await expect(page.getByTestId('data-folder-change')).toBeFocused()
    expect(await moves(page)).toEqual([{ folder: ICLOUD, mode: 'move' }])
    await shoot(page, 'settings-icloud')
  })

  test('a board already in iCloud asks which data to keep', async ({ page }) => {
    await openSources(page, { icloudFolder: ICLOUD, folders: { [ICLOUD]: { envelope: board() } } })
    await page.getByTestId('data-folder-icloud').click()
    const dialog = page.getByRole('dialog', { name: 'Datenordner ändern' })
    await expect(dialog.getByText('Vorhandene Daten verwenden')).toBeVisible()
    expect(await moves(page)).toEqual([])
  })

  test('iCloud switched off: one sentence, nothing changes', async ({ page }) => {
    await openSources(page)
    await page.getByTestId('data-folder-icloud').click()
    await expect(page.getByTestId('data-folder-icloud-hint')).toContainText('Systemeinstellungen')
    expect(await moves(page)).toEqual([])
    await shoot(page, 'settings-icloud-off')
  })

  test('the picked folder goes through Rust, which keeps its access', async ({ page }) => {
    await openSources(page, { pick: '/Users/test/Sync' })
    await page.getByTestId('data-folder-change').click()
    await expect(page.getByTestId('data-folder-target')).toHaveText('/Users/test/Sync')
    expect((await stubState(page)).calls.some(call => call.cmd === 'data_pick_folder')).toBe(true)
  })

  test('the store updates the app: no check, no switch, no GitHub page', async ({ page }) => {
    await install(page, { envelope: board() })
    await page.goto('/settings/updates')
    await expect(page.getByTestId('updates-status')).toHaveText('Neue Versionen kommen über den App Store.')
    await expect(page.getByTestId('updates-check')).toHaveCount(0)
    await expect(page.getByTestId('updates-auto-setting')).toHaveCount(0)
    await shoot(page, 'updates')
    await page.goto('/settings/github')
    await expect(page).toHaveURL(/\/settings$/)
  })
})

test.describe('Mac App Store build: first run', () => {
  test('the tick in step 2 starts the board in iCloud', async ({ page }) => {
    await install(page, { icloudFolder: ICLOUD })
    await page.goto('/welcome')
    await expect(page.getByTestId('welcome-icloud')).toHaveCount(0)
    await page.getByTestId('welcome-choice-local').click()
    await expect(page.getByTestId('local-source-todoist')).toHaveCount(0)
    await page.getByTestId('local-source-icloud').click()
    await shoot(page, 'welcome-step-2')
    await page.getByTestId('local-confirm').click()
    await expect(page).toHaveURL(/\/tasks/)
    expect(await moves(page)).toEqual([{ folder: ICLOUD, mode: 'move' }])
  })

  test('iCloud switched off keeps the user in step 2 with the way out', async ({ page }) => {
    await install(page, {})
    await page.goto('/welcome')
    await page.getByTestId('welcome-choice-local').click()
    await page.getByTestId('local-source-icloud').click()
    await page.getByTestId('local-confirm').click()
    await expect(page.getByTestId('local-icloud-problem')).toContainText('Systemeinstellungen')
    await page.getByTestId('local-source-icloud').click()
    await expect(page.getByTestId('local-icloud-problem')).toHaveCount(0)
    await page.getByTestId('local-confirm').click()
    await expect(page).toHaveURL(/\/tasks/)
    expect(await moves(page)).toEqual([])
  })

  test('a second Mac opens the board of the first one', async ({ page }) => {
    await install(page, { icloudFolder: ICLOUD, folders: { [ICLOUD]: { envelope: board() } } })
    await page.goto('/welcome')
    await expect(page.getByTestId('welcome-icloud')).toBeVisible()
    await shoot(page, 'welcome-second-mac')
    await page.getByTestId('welcome-icloud').click()
    await expect(page).toHaveURL(/\/tasks/)
    await expect(page.locator('#column-open-list .task-wrapper')).toHaveCount(2)
    expect(await moves(page)).toEqual([{ folder: ICLOUD, mode: 'use' }])
  })
})

test('the direct Mac app offers neither', async ({ page }) => {
  await installTauriStub(page.context(), { data: { envelope: board() } })
  await page.goto('/settings?tab=sources')
  await expect(page.getByTestId('data-folder-change')).toBeVisible()
  await expect(page.getByTestId('data-folder-icloud')).toHaveCount(0)
})
