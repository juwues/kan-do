import { test, expect, type Page } from '@playwright/test'
import { seedNotionBoard, DEFAULT_NOTION_SEED_CONFIG } from './helpers/seed'
import { NOTION_STUB_API_KEY } from './helpers/constants'
import recordedSelectSource from '../fixtures/notion/recorded/select/data-source.json' with { type: 'json' }
import recordedSelectQuery from '../fixtures/notion/recorded/select/query-page-1.json' with { type: 'json' }
import recordedStatusSource from '../fixtures/notion/recorded/status/data-source.json' with { type: 'json' }
import recordedStatusQuery from '../fixtures/notion/recorded/status/query-page-1.json' with { type: 'json' }

/**
 * The server-side Notion stub keeps page state per session token: a status write is
 * read back by the app's bidirectional sync and survives a reload (fresh data-source query).
 * Uses seedNotionBoard defaults only — they must match tests/fixtures/notion/databases.json.
 */

const column = (page: Page, key: string) => page.locator(`#column-${key}-list`)
const TITLE = 'Fokusaufgabe vorbereiten' // page-1 in tests/fixtures/notion/tasks.json (Today → Offen)

async function moveTo(page: Page, title: string, target: string) {
  await page.locator('.task-wrapper', { hasText: title }).first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Status ändern' }).click()
  await page.getByRole('menuitem', { name: target, exact: true }).click()
}

test.describe('Notion stub page state', () => {
  test('seed defaults load the stub board and a status write sticks', async ({ context, page, baseURL }) => {
    await seedNotionBoard(context)
    await page.goto(`${baseURL}/tasks`)
    await expect(column(page, 'open').getByText(TITLE)).toBeVisible()

    const readBack = page.waitForResponse((res) => res.url().includes('/api/notion/pages?pageId=page-1'))
    await moveTo(page, TITLE, 'Wartet')
    await readBack
    await expect(column(page, 'waiting').getByText(TITLE)).toBeVisible()
    await expect(column(page, 'open').getByText(TITLE)).toHaveCount(0)

    await page.reload()
    await expect(column(page, 'waiting').getByText(TITLE)).toBeVisible()
  })

  test('a new test starts from the fixture again', async ({ context, page, baseURL }) => {
    await seedNotionBoard(context)
    await page.goto(`${baseURL}/tasks`)
    await expect(column(page, 'open').getByText(TITLE)).toBeVisible()
  })
})

test.describe('A removed time box reaches Notion (#780)', () => {
  const timeboxMenu = async (page: Page) => {
    await page.locator('.task-wrapper', { hasText: TITLE }).first().click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Timebox setzen' }).click()
  }

  test('"Timebox entfernen" empties the Notion property, and a fresh fetch keeps it empty', async ({ context, page, baseURL }) => {
    await seedNotionBoard(context)
    await page.goto(`${baseURL}/tasks`)
    await expect(column(page, 'open').getByText(TITLE)).toBeVisible()

    await timeboxMenu(page)
    const write = page.waitForRequest((req) => req.url().includes('/api/notion/update-task') && req.method() !== 'GET')
    const readBack = page.waitForResponse((res) => res.url().includes('/api/notion/pages?pageId=page-1'))
    await page.getByRole('menuitem', { name: 'Timebox entfernen' }).click()
    const sent = (await write).postDataJSON() as { pageId: string; properties: Record<string, unknown> }
    expect(sent.pageId).toBe('page-1')
    expect(Object.values(sent.properties.Timebox as Record<string, unknown>)).toEqual([null])
    await readBack

    // A fresh fetch from the stub reads the page as Notion holds it: no time box, so the menu offers no removal
    await page.reload()
    await expect(column(page, 'open').getByText(TITLE)).toBeVisible()
    await timeboxMenu(page)
    await expect(page.getByRole('menuitem', { name: 'Timebox entfernen' })).toHaveCount(0)
  })
})

test.describe('Custom property the task has no entry for yet (#184)', () => {
  const config = {
    propertyMapping: {
      ...DEFAULT_NOTION_SEED_CONFIG.propertyMapping,
      customProperties: [{ key: 'kommentar', name: 'Kommentar', type: 'text', enabled: true }],
    },
  }

  test('a value typed into the empty row is kept, synced and survives a reload', async ({ context, page, baseURL }) => {
    await seedNotionBoard(context, undefined, config)
    await page.goto(`${baseURL}/tasks/page-1`)
    await expect(page.getByRole('dialog')).toBeVisible()
    // #1130: the custom rows follow the fixed rows in the always visible property column (the tab "Eigenschaften" of #870 is gone)
    const row = page.getByTestId('task-property-row').filter({ hasText: 'Kommentar' })
    await expect(row).toBeVisible()

    const write = page.waitForRequest((req) => req.url().includes('/api/notion/update-task'))
    await row.getByRole('button', { name: /^Kommentar: / }).click()
    const input = row.getByRole('textbox', { name: 'Kommentar' })
    await input.fill('Erster Stand')
    await input.press('Enter')

    expect(JSON.stringify((await write).postDataJSON())).toContain('Erster Stand')
    await expect(row.getByRole('button', { name: 'Kommentar: Erster Stand' })).toBeVisible()

    await page.reload()
    await expect(page.getByRole('dialog')).toBeVisible()
    await expect(
      page.getByTestId('task-property-row').filter({ hasText: 'Kommentar' }).getByRole('button', { name: 'Kommentar: Erster Stand' }),
    ).toBeVisible()
  })

  test('saving an empty value on the missing row syncs nothing', async ({ context, page, baseURL }) => {
    await seedNotionBoard(context, undefined, config)
    await page.goto(`${baseURL}/tasks/page-1`)
    await expect(page.getByRole('dialog')).toBeVisible()
    const row = page.getByTestId('task-property-row').filter({ hasText: 'Kommentar' })
    const writes: string[] = []
    page.on('request', (req) => {
      if (req.url().includes('/api/notion/update-task')) writes.push(req.url())
    })
    await row.getByRole('button', { name: /^Kommentar: / }).click()
    const input = row.getByRole('textbox', { name: 'Kommentar' })
    await input.fill('')
    await input.press('Enter')

    await expect(row).toBeVisible()
    await page.waitForTimeout(500)
    expect(writes).toEqual([])
  })
})

test.describe('Recorded Notion responses (#995)', () => {
  // `data=recorded`: the stub replays real responses recorded from the sandbox (tests/fixtures/notion/recorded/)
  const RECORDED = {
    select: { source: recordedSelectSource.response.body, query: recordedSelectQuery.response.body },
    status: { source: recordedStatusSource.response.body, query: recordedStatusQuery.response.body },
  } as const
  const OFFEN = 'Angebot für Kunde A schreiben' // first row of the recorded query (Today)

  for (const variant of ['select', 'status'] as const) {
    test(`${variant} Status: the board loads the recorded pages and a status move reads back in Notion's read shape`, async ({ context, page, baseURL }) => {
      const { source, query } = RECORDED[variant]
      const token = `${NOTION_STUB_API_KEY}:data=recorded:${variant === 'status' ? 'status=native:' : ''}${crypto.randomUUID()}`
      await seedNotionBoard(context, [], { token, databaseId: source.parent.database_id, dataSourceId: source.id })
      await page.goto(`${baseURL}/tasks`)

      await expect(column(page, 'open').getByText(OFFEN)).toBeVisible()
      await expect(column(page, 'progress').getByText('Release-Notes formulieren')).toBeVisible()
      await expect(column(page, 'waiting').getByText('Rückmeldung von Legal abwarten')).toBeVisible()

      await moveTo(page, OFFEN, 'Wartet')
      await expect(column(page, 'waiting').getByText(OFFEN)).toBeVisible()

      const pageId = query.results.find((row) => row.properties.Name.title[0]?.plain_text === OFFEN)!.id
      const waiting = (source.properties.Status as { [key: string]: { options: Array<{ id: string; name: string; color: string }> } })[variant]!.options
        .find((option) => option.name === 'Waiting')!
      await expect
        .poll(async () => {
          const res = await page.request.get(`/api/notion/pages?pageId=${pageId}`, { headers: { Authorization: `Bearer ${token}` } })
          return (await res.json()).properties.Status
        })
        .toEqual({ id: source.properties.Status.id, type: variant, [variant]: { id: waiting.id, name: 'Waiting', color: waiting.color } })
    })
  }
})
