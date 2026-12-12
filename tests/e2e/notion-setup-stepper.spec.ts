import { test, expect, type BrowserContext } from '@playwright/test'
import { moreButton, openSettings, sourceAction } from './helpers/appNav'
import { NOTION_STUB_API_KEY } from './helpers/constants'
import { notionStubSessionToken, seedLocalBoard } from './helpers/seed'
import stubSchema from '../fixtures/notion/database-schema.json' with { type: 'json' }

// Minimal E2E: Stepper presence and steps per mode (settings vs setup)

const seedBoardNotion = {
  boardConfig: { sources: { connected: ['notion'], default: 'notion' } },
  columns: [
    { idClassSuffix: 'open', taskStatus: 0, taskOrder: [], taskPositions: {} },
    { idClassSuffix: 'progress', taskStatus: 1, taskOrder: [], taskPositions: {} },
    { idClassSuffix: 'waiting', taskStatus: 2, taskOrder: [], taskPositions: {} },
    { idClassSuffix: 'done', taskStatus: 3, taskOrder: [], taskPositions: {} },
  ],
  grouping: { enabled: false, key: null },
}

const seedNotionConfig = {
  config: {
    token: 'test-token',
    databaseId: 'db-123',
    propertyMapping: {
      title: 'Name',
      status: 'Status',
      dueDate: null,
      priority: null,
      timeBox: null,
      timeSpent: null,
      timeSpentUnit: 'minutes',
      customProperties: []
    },
    statusMapping: {
      today: 'Today',
      doing: 'Doing',
      done: 'Done',
      waiting: 'Waiting'
    }
  }
}

test.describe('Notion Setup Stepper', () => {
  test.describe('Settings mode', () => {
    test.beforeEach(async ({ context }) => {
      await context.addInitScript(({ board, notion }) => {
        localStorage.setItem('board-store', JSON.stringify(board))
        localStorage.setItem('notionConfig', JSON.stringify(notion))
      }, { board: seedBoardNotion, notion: seedNotionConfig })
    })

    test('shows 3 steps and navigates mapping -> custom -> status', async ({ page, baseURL }) => {
      await page.goto(baseURL! + '/tasks')

      // ⋯ -> Einstellungen opens the Speicherorte page; its Notion row leads to the dedicated settings page
      await expect(moreButton(page)).toBeVisible({ timeout: 7000 })
      await openSettings(page, 'sources')
      await expect(page).toHaveURL(/\/settings(\?tab=sources)?$/)
      await sourceAction(page, 'notion', 'Notion-Einstellungen')

      await expect(page).toHaveURL(/\/settings\/notion/)

      // Tabs that correspond to the old stepper sections
      await expect(page.getByText('Eigenschaften', { exact: true }).first()).toBeVisible()
      await expect(page.getByText('Weitere Felder', { exact: true }).first()).toBeVisible()
      await expect(page.getByText('Status', { exact: true }).first()).toBeVisible()
    })
  })

  test.describe('Tabs on a phone (#625)', () => {
    test.beforeEach(async ({ context }) => {
      await context.addInitScript(({ board, notion }) => {
        localStorage.setItem('board-store', JSON.stringify(board))
        localStorage.setItem('notionConfig', JSON.stringify(notion))
      }, { board: seedBoardNotion, notion: seedNotionConfig })
    })

    test('at 390px the tabs are a horizontal, non-sticky row and the panel keeps the full width', async ({ page, baseURL }) => {
      await page.setViewportSize({ width: 390, height: 420 })
      await page.goto(baseURL! + '/settings/notion')
      const list = page.getByRole('tablist')
      await expect(list).toBeVisible()
      await expect(list).toHaveAttribute('aria-orientation', 'horizontal')
      // The panel is the content column (390 - 2 x 16 padding), not the ~100px left beside a vertical list
      const panel = page.getByRole('tabpanel')
      await expect(panel).toBeVisible()
      expect((await panel.boundingBox())!.width).toBeGreaterThanOrEqual(340)
      // The list sits above the panel (the light tab style's 1px bottom border overlaps it by `-mb-px`, #368)
      expect((await list.boundingBox())!.y + (await list.boundingBox())!.height - 1).toBeLessThanOrEqual((await panel.boundingBox())!.y)
      // No sideways page scroll; the tabs that do not fit scroll inside the list
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
      // Not stuck at the viewport top (the phone bar is at the bottom, there is no offset to stick at)
      await expect(list).not.toHaveCSS('position', 'sticky')
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100)
      expect((await list.boundingBox())!.y).toBeLessThan(0)
      // The selected tab's underline is visible: the scrolling list must not clip it (#368)
      const indicator = list.locator('[data-slot="indicator"]')
      const [lb, ib] = [await list.evaluate(el => el.getBoundingClientRect().bottom - parseFloat(getComputedStyle(el).borderBottomWidth)), await indicator.boundingBox()]
      expect(ib!.y + ib!.height).toBeLessThanOrEqual(lb + 0.5)
      expect(await list.evaluate(el => el.scrollHeight <= el.clientHeight)).toBe(true)
      // 44px hit areas
      expect((await list.getByRole('tab').first().boundingBox())!.height).toBeGreaterThanOrEqual(44)
    })

    test('at 390px the arrow keys are left/right and the chosen tab scrolls into view', async ({ page, baseURL }) => {
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto(baseURL! + '/settings/notion')
      const tabs = page.getByRole('tablist').getByRole('tab')
      await tabs.first().focus()
      await page.keyboard.press('ArrowRight')
      await expect(tabs.nth(1)).toBeFocused()
      await page.keyboard.press('ArrowDown') // vertical keys do nothing in a horizontal list
      await expect(tabs.nth(1)).toBeFocused()
      // The last tab ("Status") is off-screen to begin with; selecting it brings it fully into the list's box
      const last = tabs.last()
      await last.click()
      await expect(last).toHaveAttribute('data-state', 'active')
      await expect.poll(async () => {
        const [tab, list] = [(await last.boundingBox())!, (await page.getByRole('tablist').boundingBox())!]
        return tab.x >= list.x - 1 && tab.x + tab.width <= list.x + list.width + 1
      }).toBe(true)
    })

    test('the tabs are one horizontal row at every width (#603) and keep the active tab when the width changes', async ({ page, baseURL }) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto(baseURL! + '/settings/notion')
      const list = page.getByRole('tablist')
      await expect(list).toHaveAttribute('aria-orientation', 'horizontal')
      // An edit in progress in the panel survives a resize (same panel, only the row changes)
      await page.getByRole('button', { name: 'Datenbank ändern' }).click()
      await expect(page.getByRole('button', { name: 'Abbrechen' }).first()).toBeVisible()
      await page.setViewportSize({ width: 390, height: 844 })
      await expect(list).toHaveAttribute('aria-orientation', 'horizontal')
      await expect(page.getByRole('button', { name: 'Abbrechen' }).first()).toBeVisible()
      await page.getByRole('tab', { name: 'Status' }).click()
      await expect.poll(async () => {
        const [tab, row] = [(await page.getByRole('tab', { name: 'Status' }).boundingBox())!, (await list.boundingBox())!]
        return tab.x >= row.x - 1 && tab.x + tab.width <= row.x + row.width + 1
      }).toBe(true)
      await page.setViewportSize({ width: 1280, height: 800 })
      await expect(list).toHaveAttribute('aria-orientation', 'horizontal')
      await expect(page.getByRole('tab', { name: 'Status' })).toHaveAttribute('data-state', 'active')
    })
  })

  test.describe('Priority tab (#617)', () => {
    // The stub schema has no priority property: the Status select stands in with its four options
    test('Save stays disabled until the mapping changes, then stores the new shape', async ({ context, page, baseURL }) => {
      await context.addInitScript(({ board, notion }) => {
        localStorage.setItem('board-store', JSON.stringify(board))
        localStorage.setItem('notionConfig', JSON.stringify(notion))
      }, {
        board: seedBoardNotion,
        notion: {
          config: {
            ...seedNotionConfig.config,
            token: 'notion_test_stub',
            dataSourceId: 'ds-123',
            propertyMapping: { ...seedNotionConfig.config.propertyMapping, priority: 'Status' },
            // The shape before #617: shown in the new form, replaced on save
            priorityMapping: { urgent: null, high: 'Today', medium: null, low: null },
          },
        },
      })
      // The stub's database has no properties: serve the fixture schema for the database details
      await page.route('**/api/notion/database?*', async (route) => {
        const url = new URL(route.request().url())
        if (!url.searchParams.get('id')) return route.fallback()
        const response = await route.fetch()
        const database = await response.json()
        await route.fulfill({ response, json: { ...database, properties: stubSchema } })
      })
      await page.goto(baseURL! + '/settings/notion')
      await page.getByRole('tab', { name: 'Priorität' }).click()
      const panel = page.getByRole('tabpanel')
      const save = panel.getByRole('button', { name: /Speichern/ })
      await expect(panel.getByTestId('priority-map-high')).toBeVisible()
      await expect(save).toBeDisabled()

      await panel.getByTestId('priority-map-regular').click()
      await page.getByRole('option', { name: 'Doing' }).click()
      await page.keyboard.press('Escape')
      await expect(save).toBeEnabled()

      await save.click()
      await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('notionConfig')!).config.priorityMapping))
        .toEqual({ high: ['Today'], regular: ['Doing'], low: [] })
      await expect(save).toBeDisabled()
    })
  })

  test.describe('Priority tab dirty state (#627)', () => {
    // A priority property with names the suggestion fits, so a late schema load does assign levels
    const prioritySchema = {
      ...stubSchema,
      Priorität: {
        id: 'prop-prio',
        name: 'Priorität',
        type: 'select',
        select: { options: ['Hoch', 'Mittel', 'Niedrig'].map((name) => ({ id: name, name, color: 'gray' })) },
      },
    }

    async function seedPriorityTab(context: BrowserContext, priorityMapping?: unknown) {
      await context.addInitScript(({ board, notion }) => {
        localStorage.setItem('board-store', JSON.stringify(board))
        localStorage.setItem('notionConfig', JSON.stringify(notion))
      }, {
        board: seedBoardNotion,
        notion: {
          config: {
            ...seedNotionConfig.config,
            token: 'notion_test_stub',
            dataSourceId: 'ds-123',
            propertyMapping: { ...seedNotionConfig.config.propertyMapping, priority: 'Priorität' },
            ...(priorityMapping ? { priorityMapping } : {}),
          },
        },
      })
    }

    test('Cancel without a stored mapping restores the untouched form and disables Save', async ({ context, page, baseURL }) => {
      await seedPriorityTab(context)
      await page.route('**/api/notion/database?*', async (route) => {
        if (!new URL(route.request().url()).searchParams.get('id')) return route.fallback()
        const response = await route.fetch()
        await route.fulfill({ response, json: { ...(await response.json()), properties: prioritySchema } })
      })
      await page.goto(baseURL! + '/settings/notion')
      await page.getByRole('tab', { name: 'Priorität' }).click()
      const panel = page.getByRole('tabpanel')
      const save = panel.getByRole('button', { name: /Speichern/ })
      const high = panel.getByTestId('priority-map-high')
      const regular = panel.getByTestId('priority-map-regular')
      await expect(high).toContainText('Hoch')
      await expect(regular).toContainText('Mittel')
      await expect(save).toBeDisabled()

      await regular.click()
      await page.getByRole('option', { name: 'Mittel' }).click()
      await page.keyboard.press('Escape')
      await expect(save).toBeEnabled()
      await expect(regular).not.toContainText('Mittel')

      await panel.getByRole('button', { name: 'Abbrechen' }).click()
      await expect(save).toBeDisabled()
      await expect(high).toContainText('Hoch')
      await expect(regular).toContainText('Mittel')
      await expect(panel.getByTestId('priority-map-low')).toContainText('Niedrig')
    })

    test('a schema that loads after the tab opened keeps Save disabled', async ({ context, page, baseURL }) => {
      await seedPriorityTab(context)
      let release: () => void = () => {}
      const gate = new Promise<void>((resolve) => { release = resolve })
      await page.route('**/api/notion/database?*', async (route) => {
        if (!new URL(route.request().url()).searchParams.get('id')) return route.fallback()
        await gate
        const response = await route.fetch()
        await route.fulfill({ response, json: { ...(await response.json()), properties: prioritySchema } })
      })
      await page.goto(baseURL! + '/settings/notion')
      await page.getByRole('tab', { name: 'Priorität' }).click()
      const panel = page.getByRole('tabpanel')
      const save = panel.getByRole('button', { name: /Speichern/ })
      await expect(panel.getByTestId('priority-map-high')).toBeVisible()
      await expect(save).toBeDisabled()

      release()
      await expect(panel.getByTestId('priority-map-high')).toContainText('Hoch')
      await expect(save).toBeDisabled()
      await expect(panel.getByRole('button', { name: 'Abbrechen' })).toHaveCount(0)
      // A held request whose handler is still between `route.fetch()` and `fulfill` when the test ends has its response
      // disposed under it ("Response has been disposed", "Route is already handled") and fails a test whose assertions all passed (kd#214):
      // the routes come off here, and what a handler still throws after that is not the test's result.
      await page.unrouteAll({ behavior: 'ignoreErrors' })
    })

    test('Cancel with a stored mapping still resets to it', async ({ context, page, baseURL }) => {
      await seedPriorityTab(context, { high: ['Hoch'], regular: [], low: ['Niedrig'] })
      await page.route('**/api/notion/database?*', async (route) => {
        if (!new URL(route.request().url()).searchParams.get('id')) return route.fallback()
        const response = await route.fetch()
        await route.fulfill({ response, json: { ...(await response.json()), properties: prioritySchema } })
      })
      await page.goto(baseURL! + '/settings/notion')
      await page.getByRole('tab', { name: 'Priorität' }).click()
      const panel = page.getByRole('tabpanel')
      const high = panel.getByTestId('priority-map-high')
      await expect(high).toContainText('Hoch')
      await high.click()
      await page.getByRole('option', { name: 'Mittel' }).click()
      await page.keyboard.press('Escape')
      await expect(high).toContainText('Mittel')

      await panel.getByRole('button', { name: 'Abbrechen' }).click()
      await expect(high).not.toContainText('Mittel')
      await expect(high).toContainText('Hoch')
      // A level stored as empty stays empty: the suggestion does not refill it
      await expect(panel.getByTestId('priority-map-regular')).not.toContainText('Mittel')
      await expect(panel.getByRole('button', { name: /Speichern/ })).toBeDisabled()
    })

    test('a level stored as empty stays empty on open and in the next save (#636)', async ({ context, page, baseURL }) => {
      await seedPriorityTab(context, { high: ['Hoch'], regular: [], low: ['Niedrig'] })
      await page.route('**/api/notion/database?*', async (route) => {
        if (!new URL(route.request().url()).searchParams.get('id')) return route.fallback()
        const response = await route.fetch()
        await route.fulfill({ response, json: { ...(await response.json()), properties: prioritySchema } })
      })
      await page.goto(baseURL! + '/settings/notion')
      await page.getByRole('tab', { name: 'Priorität' }).click()
      const panel = page.getByRole('tabpanel')
      const save = panel.getByRole('button', { name: /Speichern/ })
      const regular = panel.getByTestId('priority-map-regular')
      await expect(panel.getByTestId('priority-map-high')).toContainText('Hoch')
      await expect(panel.getByTestId('priority-map-low')).toContainText('Niedrig')
      // Mittel fits Regular by name, but the stored mapping leaves it empty
      await expect(regular).not.toContainText('Mittel')
      await expect(save).toBeDisabled()

      // Editing another level must not persist an unseen suggestion for Regular
      const low = panel.getByTestId('priority-map-low')
      await low.click()
      await page.getByRole('option', { name: 'Niedrig' }).click()
      await page.keyboard.press('Escape')
      await expect(save).toBeEnabled()
      await save.click()
      await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('notionConfig')!).config.priorityMapping))
        .toEqual({ high: ['Hoch'], regular: [], low: [] })
    })
  })

  test.describe('Setup mode', () => {
    test('shows the guide rail on the welcome page (no dialog) with the first step current (#43)', async ({ page, baseURL }) => {
      await page.goto(baseURL! + '/welcome')

      // Entry since #294: Loslegen -> step 2 -> tick Notion -> "Mit Notion einrichten"
      await page.getByRole('button', { name: 'Jetzt starten' }).click()
      await page.getByRole('checkbox', { name: 'Notion' }).click()
      await page.getByRole('button', { name: 'Mit Notion einrichten' }).click()

      const flow = page.getByTestId('notion-setup-flow')
      await expect(page.getByRole('dialog')).toHaveCount(0)
      const steps = flow.getByTestId('notion-setup-steps')
      for (const label of ['Vorbereitung', 'Token', 'Datenbank', 'Eigenschaften', 'Weitere Eigenschaften', 'Status']) {
        await expect(steps.getByText(label, { exact: true })).toBeVisible()
      }

      // The rail is non-interactive: no focusable/dead buttons, active step exposed
      await expect(steps.getByRole('button')).toHaveCount(0)
      await expect(steps.locator('[aria-current="step"]')).toHaveCount(1)
      await expect(steps.locator('[aria-current="step"]')).toContainText('Vorbereitung')

      // We deliberately do not proceed here as token validation would require API
    })

    test('a database with Notion sub-items: the mapping step preselects "Teilaufgaben" with the sub-item relation (#949 D3)', async ({ page, baseURL }) => {
      await page.goto(baseURL! + '/welcome')
      await page.getByTestId('welcome-choice-local').click()
      await page.getByTestId('local-source-notion').click()
      await page.getByTestId('local-confirm').click()
      const flow = page.getByTestId('notion-setup-flow')
      const proceed = page.getByTestId('wizard-proceed')
      await proceed.click() // the intro
      await flow.getByPlaceholder('Integrationstoken eingeben').fill(`notion_test_stub:subitems:${crypto.randomUUID()}`)
      await proceed.click()
      await expect(flow.getByRole('group', { name: 'Datenbank', exact: true })).toBeFocused()
      await expect(proceed).toBeEnabled()
      await proceed.click()
      const field = flow.getByRole('combobox', { name: 'Teilaufgaben' })
      await expect(field).toBeVisible()
      await expect(field).toHaveText(/Sub-item/)
      await expect(flow.getByTestId('notion-mapping-subtasks-consequence')).toHaveCount(0)
    })

    test('the intro "Vorbereitung" comes first: Weiter leads to the token, Back returns with the typed token kept, Back again leaves (#441)', async ({ page, baseURL }) => {
      await page.goto(baseURL! + '/welcome')
      await page.getByRole('button', { name: 'Jetzt starten' }).click()
      await page.getByRole('checkbox', { name: 'Notion' }).click()
      await page.getByRole('button', { name: 'Mit Notion einrichten' }).click()

      const flow = page.getByTestId('notion-setup-flow')
      // The intro: diagram, sentence, label and three chips; nothing to fill in, no visible heading
      await expect(flow.getByText('Deine Aufgaben bleiben in Notion.')).toBeVisible()
      await expect(flow.getByText('Das brauchst du')).toBeVisible()
      await expect(flow.getByRole('list', { name: 'Das brauchst du' }).getByRole('listitem')).toHaveText(['Notion-Konto', 'Aufgaben-Datenbank', 'Token'])
      await expect(flow.getByPlaceholder('Integrationstoken eingeben')).toBeHidden()
      await expect(flow.getByRole('heading')).toHaveCount(0) // the rail names the step (#649)

      const proceed = page.getByTestId('wizard-proceed')
      await expect(proceed).toHaveText('Weiter')
      await proceed.click()
      const token = flow.getByPlaceholder('Integrationstoken eingeben')
      await expect(token).toBeVisible()
      await expect(flow.getByRole('group', { name: 'Token' })).toBeFocused()
      // #745: terms and privacy notice where the user connects (Notion Developer Terms § 4.2), no affiliation (§ 5.9)
      const legal = flow.getByTestId('notion-token-legal')
      await expect(legal.getByRole('link', { name: 'Nutzungsbedingungen' })).toHaveAttribute('href', /\/kan-do\/nutzungsbedingungen\/$/)
      await expect(legal.getByRole('link', { name: 'Datenschutzhinweisen' })).toHaveAttribute('href', /\/kan-do\/datenschutz\/$/)
      await expect(legal).toContainText('Kan-do ist mit keinem der beiden Unternehmen verbunden.')
      await token.fill('secret_typed_token')

      await page.getByTestId('setup-back').click() // from the token step back to the intro
      await expect(flow.getByText('Deine Aufgaben bleiben in Notion.')).toBeVisible()
      await expect(token).toBeHidden()
      await proceed.click()
      await expect(token).toHaveValue('secret_typed_token')

      await page.getByTestId('setup-back').click()
      await expect(page.getByTestId('setup-back')).toHaveText('Zurück zur Auswahl')
      await page.getByTestId('setup-back').click() // from the intro leaves the flow
      await expect(flow).toHaveCount(0)
      await expect(page.getByTestId('local-setup-flow')).toBeVisible()
    })
  })
  test.describe('Database step (#1216)', () => {
    test('the step keeps its layout when the select replaces the loading line', async ({ context, page, baseURL }) => {
      await seedLocalBoard(context)
      await page.goto(baseURL! + '/settings?tab=sources')
      await page.getByTestId('source-connect-notion').click()
      const flow = page.getByTestId('notion-setup-flow')
      const proceed = page.getByTestId('wizard-proceed')
      await expect(flow).toBeVisible()
      await proceed.click() // the intro
      // A slow stub (2.5 s per call) holds the loading line on screen long enough to measure it
      await flow.getByPlaceholder('Integrationstoken eingeben').fill(`${NOTION_STUB_API_KEY}:latency=2500:${crypto.randomUUID()}`)
      await proceed.click()
      const loading = flow.getByRole('status').filter({ hasText: 'Datenbanken' })
      await expect(loading).toBeVisible()
      // Settled: the pane's slide ends after 300 ms, the load after 2.5 s; one read of both boxes, so the load cannot end between them
      await page.waitForTimeout(450)
      const measure = () => flow.evaluate((root) => {
        const top = (el: Element | null) => el?.getBoundingClientRect().y ?? null
        const height = (el: Element | null) => el?.getBoundingClientRect().height ?? null
        return {
          loading: height(root.querySelector('[role="status"]')),
          select: height(root.querySelector('[role="combobox"]')),
          note: top(root.querySelector('[data-testid="notion-schema-note"]')),
        }
      })
      const whileLoading = await measure()
      expect(whileLoading.select, 'still loading').toBeNull()
      await expect(flow.getByRole('combobox')).toBeVisible()
      await page.waitForTimeout(450)
      const afterLoading = await measure()
      // The line holds the select's height, so what sits under it does not move in one frame when the select arrives
      expect(whileLoading.loading!, 'the loading line is as tall as the select').toBeCloseTo(afterLoading.select!, 0)
      expect(afterLoading.note!, 'the schema note stays where it was').toBeCloseTo(whileLoading.note!, 0)
    })
  })
  test.describe('Database step ends empty or in an error (#1218)', () => {
    // The stub always answers with databases: the databases call is answered here, late enough for the loading line to settle on screen
    const answers = {
      empty: { text: 'Keine Datenbanken gefunden.', answer: { json: [] } },
      error: { text: 'Überprüfe dein Token und versuche es erneut.', answer: { status: 400, json: { statusMessage: 'Das Token sieht keine Datenbank' } } },
    } as const
    for (const [state, { text, answer }] of Object.entries(answers)) {
      for (const motion of ['no-preference', 'reduce'] as const) {
        test(`the schema note glides to its new place when the load ends ${state} (${motion})`, async ({ context, page, baseURL }) => {
          await seedLocalBoard(context)
          await context.route(/\/api\/notion\/databases(\?|$)/, async (route) => {
            await new Promise(resolve => setTimeout(resolve, 1200))
            await route.fulfill(answer)
          })
          await page.emulateMedia({ reducedMotion: motion })
          await page.setViewportSize({ width: 1280, height: 1500 })
          await page.goto(baseURL! + '/settings?tab=sources')
          await page.getByTestId('source-connect-notion').click()
          const flow = page.getByTestId('notion-setup-flow')
          const proceed = page.getByTestId('wizard-proceed')
          await expect(flow).toBeVisible()
          await proceed.click() // the intro
          await flow.getByPlaceholder('Integrationstoken eingeben').fill(notionStubSessionToken())
          await proceed.click()
          await expect(flow.getByRole('status').filter({ hasText: 'Datenbanken' })).toBeVisible()
          await page.waitForTimeout(450) // the pane's slide has ended
          // The note's drawn top (transforms included) and the frame's time, in every frame until the answer is on screen and the pane has settled
          await page.evaluate(() => {
            const w = window as unknown as { __frames: { top: number, at: number }[], __noteAnimated: boolean, __stateAnimated: boolean, __noteDone: boolean }
            w.__frames = []
            w.__noteAnimated = false
            w.__stateAnimated = false
            w.__noteDone = false
            const tick = (at: number) => {
              const note = document.querySelector('[data-testid="notion-schema-note"]')
              if (note) {
                w.__frames.push({ top: note.getBoundingClientRect().top, at })
                if (note.getAnimations().length > 0) w.__noteAnimated = true
                if (document.querySelector('[data-testid="notion-database-state"]')?.getAnimations().length) w.__stateAnimated = true
              }
              if (!w.__noteDone) requestAnimationFrame(tick)
            }
            requestAnimationFrame(tick)
          })
          await expect(flow.getByText(text)).toBeVisible()
          await page.waitForTimeout(600)
          const { frames, noteAnimated, stateAnimated } = await page.evaluate(() => {
            const w = window as unknown as { __frames: { top: number, at: number }[], __noteAnimated: boolean, __stateAnimated: boolean, __noteDone: boolean }
            w.__noteDone = true
            return { frames: w.__frames, noteAnimated: w.__noteAnimated, stateAnimated: w.__stateAnimated }
          })
          const total = frames.at(-1)!.top - frames[0]!.top
          // A pair of frames more than 40 ms apart is a frame a loaded machine dropped (as the motion guard): a glide would read as a jump there
          const steps = frames.slice(1).flatMap((frame, i) => frame.at - frames[i]!.at > 40 ? [] : [Math.abs(frame.top - frames[i]!.top)]).filter(step => step > 0.05)
          expect(total, 'the answer makes the note move').toBeGreaterThan(2)
          if (motion === 'reduce') {
            expect(noteAnimated, 'reduced motion: nothing animates the note').toBe(false)
            expect(stateAnimated, 'reduced motion: nothing animates the state').toBe(false)
            return
          }
          // A jump is the whole way in one frame; a glide is many frames, none of them half of it
          expect(steps.length, 'the note glides over many frames').toBeGreaterThan(3)
          expect(Math.max(...steps), 'no frame moves the note over half of its way').toBeLessThan(total / 2)
          expect(stateAnimated, 'the new state is revealed with the note, so the note never slides over it').toBe(true)
        })
      }
    }
  })
})
