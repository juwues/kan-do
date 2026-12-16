import { test, expect, type Page } from './helpers/test'
import AxeBuilder from '@axe-core/playwright'
import { expectCatalogReady } from './helpers/catalog'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { seedLocalBoard, type SeedTask } from './helpers/seed'
import { FINGERPRINT_PROPERTIES, diffFingerprint, readFingerprintDir, writeFingerprintDir } from './helpers/fingerprint'

/**
 * The `/ui` components (#66, epic #58 D2/D3; one page per component and a one-page view since kd#127), served by the E2E build (KANDO_UI_CATALOG, scripts/e2e-server.mjs) and by `nuxt dev`.
 * Proof entries: UButton (Nuxt UI, matrix from the merged theme) and ExternalLink (an app component).
 *
 * The style fingerprint records the computed styles of every sample into `snapshots/ui-catalog/<Component>.json` (one file per
 * component, #117: parallel PRs on different components never conflict) and diffs against them; it does not depend on the OS, so it runs in CI. A deliberate change of a theme token, of `app.config.ts`
 * or of a component's style moves it: re-record with `PORT=<free> npm run test:e2e -- tests/e2e/ui-catalog.spec.ts --update-snapshots`
 * and commit the JSON files. (Pixel baselines stay macOS-local, `visual-regression.spec.ts`.)
 */

const FINGERPRINT_DIR = resolve(import.meta.dirname, 'snapshots/ui-catalog')
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

/** `view` is the query of a view (`c=UButton`, `v=all`); see dev-tools/ui-catalog/catalogNav.ts. */
async function openCatalog(page: Page, view: string, viewport = { width: 1280, height: 800 }) {
  await page.setViewportSize(viewport)
  await page.goto(`/ui?${view}`)
  await expectCatalogReady(page)
}

const button = (page: Page) => page.locator('#component-UButton')

/**
 * An arrow key as a hand presses it. Reka's radio checks the radio that takes the focus a tick after the focus, while
 * an arrow key is still down; Playwright's `press` releases it at once, so the radio would only take the focus.
 */
async function arrowRight(page: Page) {
  await page.keyboard.down('ArrowRight')
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-checked') === 'true')
  await page.keyboard.up('ArrowRight')
}
const values = (page: Page) => button(page).getByRole('group', { name: 'Values', exact: true })

test.describe('/ui component page: UButton', () => {
  test('shows the values the app uses first: one grid at the default size and a strip of the other sizes (kd#127)', async ({ page }) => {
    await openCatalog(page, 'c=UButton')
    const card = button(page)
    await expect(values(page).getByRole('button', { name: 'In use' })).toHaveAttribute('aria-pressed', 'true')
    // far fewer than the theme's 210 combinations, the default cell among them
    const inUse = await card.locator('[data-kd-sample^="UButton:matrix:"]').count()
    expect(inUse).toBeGreaterThan(10)
    expect(inUse).toBeLessThan(60)
    await expect(card.locator('[data-kd-sample="UButton:matrix:primary/solid/md"] button')).toBeVisible()
    await expect(card.locator('[data-kd-sample="UButton:matrix:neutral/ghost/md"] button')).toBeVisible()
    // the app's buttons all share one height now (#424): no template uses lg, so it is not in the first view
    await expect(card.locator('[data-kd-sample="UButton:matrix:primary/solid/lg"]')).toHaveCount(0)
    // a role no template uses is not in the first view
    await expect(card.locator('[data-kd-sample^="UButton:matrix:info/"]')).toHaveCount(0)
    await expect(card.locator('[data-kd-sample="UButton:state:disabled"] button')).toBeDisabled()
    await expect(card.locator('[data-kd-sample="UButton:content:icon-only"] button')).toHaveAccessibleName('Schließen')
  })

  test('States holds how it reacts, Content what goes into it: long German copy and an icon alone (#1197)', async ({ page }) => {
    await openCatalog(page, 'c=UButton')
    const labels = (part: string) => button(page).getByRole('region', { name: `UButton ${part}` }).locator('[data-kd-sample-frame] > li > p')
    await expect(labels('states')).toHaveText(['disabled', 'loading', 'focus'])
    await expect(labels('content')).toHaveText(['icon-only', 'step control: back', 'step control: forward', 'block with long German label', 'long German label with icon'])
    await expect(button(page).locator('[data-kd-sample^="UButton:state:"][data-kd-state]')).toHaveCount(3)
    await expect(button(page).locator('[data-kd-sample^="UButton:content:"]')).toHaveCount(5)
    await expect(button(page).locator('[data-kd-sample^="UButton:content:"][data-kd-state]')).toHaveCount(0)

    // ChoiceChip shows "icon only" once, as its variant; States without the stress cases, Content with the long text
    await openCatalog(page, 'c=ChoiceChip')
    const chip = page.locator('#component-ChoiceChip')
    const chipLabels = (part: string) => chip.getByRole('region', { name: `ChoiceChip ${part}` }).locator('[data-kd-sample-frame] > li > p')
    await expect(chip.locator('[data-kd-component-sheet]').getByRole('heading', { level: 3 })).toHaveText(['Variants', 'States', 'Content'])
    await expect(chipLabels('variants')).toHaveText(['chip', 'icon only'])
    await expect(chipLabels('states')).toHaveText(['picked', 'current value (ring)', 'disabled', 'focus'])
    await expect(chipLabels('content')).toHaveText(['long German text'])

    // TaskCard: the long title is content, the drag preview stays a state (the look while dragged)
    await openCatalog(page, 'c=TaskCard')
    const card = page.locator('#component-TaskCard')
    await expect(card.getByRole('region', { name: 'TaskCard states' }).locator('[data-kd-sample-frame] > li > p')).toHaveText(['drag preview'])
    await expect(card.getByRole('region', { name: 'TaskCard content' }).locator('[data-kd-sample-frame] > li > p')).toHaveText(['long-text'])
  })

  test('"Whole theme" shows every colour of the theme in the four looks and two heights of the ladder, from the keyboard', async ({ page }) => {
    await openCatalog(page, 'c=UButton')
    const card = button(page)
    const whole = values(page).getByRole('button', { name: 'Whole theme' })
    await whole.focus()
    await page.keyboard.press('Enter')
    await expect(whole).toHaveAttribute('aria-pressed', 'true')
    await expect(card.locator('[data-kd-sample^="UButton:matrix:"]')).toHaveCount(7 * 4 * 2) // 7 colour roles x the four looks x the two heights of the button ladder (the entry's `only`); a theme that gains a colour changes this on purpose
    for (const key of ['primary/solid/lg', 'neutral/link/lg', 'error/ghost/md']) {
      await expect(card.locator(`[data-kd-sample="UButton:matrix:${key}"] button`), key).toBeVisible()
    }
    for (const key of ['neutral/link/xl', 'error/outline/xs', 'primary/subtle/sm']) {
      await expect(card.locator(`[data-kd-sample="UButton:matrix:${key}"]`), key).toHaveCount(0)
    }
    await values(page).getByRole('button', { name: 'In use' }).click()
    await expect(card.locator('[data-kd-sample^="UButton:matrix:info/"]')).toHaveCount(0)
  })

  test('texts, links and neighbours come from the manifest', async ({ page }) => {
    await openCatalog(page, 'c=UButton')
    await expect(button(page)).toContainText('The one button of the app')
    // the details are labelled (#1188): a term for each value, no middle-dot line, no tier (the breadcrumb says it)
    const details = button(page).getByRole('definition').locator('xpath=ancestor::dl')
    await expect(details.getByRole('term')).toHaveText(['Kind', 'Used in', 'Library'])
    await expect(details.getByRole('definition')).toHaveText(['primitive', /^\s*\d+ files?\s*$/, /^\s*Nuxt UI/])
    // the library links its docs page (#1196)
    await expect(details.getByRole('link', { name: /^Nuxt UI docs of UButton/ })).toHaveAttribute('href', 'https://ui.nuxt.com/docs/components/button')
    await expect(details).not.toContainText('·')
    // Avoid names its neighbours as links in its sentences (#1193)
    await button(page).getByRole('list').filter({ hasText: 'Not for navigation to a page' }).getByRole('link', { name: 'ExternalLink' }).click()
    await expect(page).toHaveURL(/c=ExternalLink/)
    const link = page.locator('#component-ExternalLink')
    await expect(link.getByRole('heading', { level: 2, name: 'ExternalLink' })).toBeFocused()
    await expect(link).toContainText('Link to an external page')
    await expect(link).toContainText('Only for pages outside the app')
    await expect(page.getByRole('navigation', { name: 'Neighbours' }).getByRole('link')).not.toHaveCount(0)
  })
})

test.describe('/ui component page: Usage opens with the mount line, Avoid links its neighbours (#1193)', () => {
  test('a component named in Avoid is a link to its page; its own name and one-word names are not', async ({ page }) => {
    await openCatalog(page, 'c=TaskCard', { width: 1280, height: 900 })
    const card = page.locator('#component-TaskCard')
    const usage = card.locator('[data-kd-component-usage]')
    await expect(usage.getByRole('link', { name: 'TaskDraftCard' })).toHaveAttribute('href', /c=TaskDraftCard/)
    await expect(usage.getByRole('link', { name: 'TrashEntryRow' })).toBeVisible()
    await expect(usage.getByRole('link', { name: 'TaskCard' })).toHaveCount(0)
    // Usage opens with the mount tag, as one code run
    await expect(usage.getByRole('list').first().getByRole('listitem').first().locator('code')).toContainText('<TaskCard')
    await usage.getByRole('link', { name: 'TaskDraftCard' }).click()
    await expect(page).toHaveURL(/c=TaskDraftCard/)
  })
})

test.describe('/ui component page: wayfinding, API and behaviour (#1194, #1195, #1196, #1198)', () => {
  test('"On this page" lists the parts the page has; a link brings its heading under the bar, focuses it and keeps the address', async ({ page }) => {
    await openCatalog(page, 'c=UButton', { width: 1280, height: 900 })
    const jumps = button(page).getByRole('navigation', { name: 'On this page' })
    await expect(jumps.getByRole('link')).toHaveText(['Theme matrix', 'States', 'Content', 'Usage', 'Avoid', 'API'])
    const url = page.url()
    await jumps.getByRole('link', { name: 'Avoid' }).click()
    const avoid = button(page).getByRole('heading', { name: 'Avoid', exact: true })
    await expect(avoid).toBeFocused()
    await expect(avoid).toBeInViewport()
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
    expect(page.url()).toBe(url)
    // a library row's API is its docs page
    await jumps.getByRole('link', { name: 'API' }).click()
    await expect(button(page).getByRole('heading', { name: 'API', exact: true })).toBeFocused()
    await expect(button(page).locator('[data-kd-component-api]').getByRole('link', { name: /Nuxt UI docs of UButton/ })).toHaveAttribute('href', 'https://ui.nuxt.com/docs/components/button')
  })

  test('an app component shows its generated API and a folded Behaviour; the jump opens it (#1196, #1198)', async ({ page }) => {
    await openCatalog(page, 'c=SegmentedChoice')
    const card = page.locator('#component-SegmentedChoice')
    const api = card.locator('[data-kd-component-api]')
    const props = api.getByRole('region', { name: 'SegmentedChoice Props' })
    await expect(props.getByRole('rowheader', { name: /^label\s*required$/ })).toBeVisible()
    await expect(props.getByRole('row', { name: /^label/ })).toContainText('Names the group for screen readers')
    await expect(api.getByRole('region', { name: 'SegmentedChoice v-model' })).toBeVisible()
    const behaviour = card.locator('[data-kd-component-behaviour]')
    await expect(behaviour).not.toHaveAttribute('open', '')
    await expect(behaviour.getByRole('listitem')).toHaveCount(0)
    await card.getByRole('navigation', { name: 'On this page' }).getByRole('link', { name: 'Behaviour' }).click()
    await expect(behaviour).toHaveAttribute('open', '')
    await expect(behaviour.locator('code', { hasText: 'radiogroup' }).first()).toBeVisible()
    // @accessibility comes first where a block has it
    await openCatalog(page, 'c=TopicEditor')
    const topic = page.locator('#component-TopicEditor [data-kd-component-behaviour]')
    await topic.locator('summary').click()
    await expect(topic).toContainText('Accessibility')
    await expect(topic).toContainText('aria-describedby')
  })

  test('"Used in" opens the consumer files, a component file links to its page (#1194)', async ({ page }) => {
    await openCatalog(page, 'c=TopicEditor')
    const card = page.locator('#component-TopicEditor')
    const toggle = card.getByRole('button', { name: /^\d+ files?$/ })
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(card.locator('[data-kd-consumers]')).toHaveCount(0)
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const files = card.getByRole('list', { name: 'Files that use TopicEditor' })
    await files.getByRole('link', { name: 'components/topic/TopicEditorHost.vue' }).click()
    await expect(page).toHaveURL(/c=TopicEditorHost/)
  })

  test('a feature part without an entry links the screen it lives on; one with an entry names it under Lives on (#1194)', async ({ page, context }) => {
    // A board first (#1256): on a fresh profile `/tasks` redirects to `/welcome`, and `toHaveURL` passed only while it polled before that redirect.
    await seedLocalBoard(context)
    await openCatalog(page, 'c=BoardNotPlanned')
    const note = page.locator('#component-BoardNotPlanned').getByTestId('catalog-no-entry')
    await expect(note).toContainText('No isolated preview: see it on /tasks')
    await expect(page.locator('#component-BoardNotPlanned [data-kd-lives-on]')).toHaveCount(0)
    const link = note.getByRole('link', { name: '/tasks' })
    await expect(link).toHaveAttribute('href', '/tasks')
    await link.click()
    await expect(page).toHaveURL(/\/tasks$/)
  })

  test('the one-page view keeps the plain parts: no jump row, API, Behaviour or Used-in disclosure (its ready time has a budget)', async ({ page }) => {
    test.slow() // the one-page view's ready wait is 30 s (#1293)
    await openCatalog(page, 'v=all')
    await expect(page.getByRole('navigation', { name: 'On this page' })).toHaveCount(0)
    await expect(page.locator('[data-kd-component-api]')).toHaveCount(0)
    await expect(page.locator('[data-kd-component-behaviour]')).toHaveCount(0)
    await expect(page.locator('[data-kd-consumers-toggle]')).toHaveCount(0)
    await expect(page.locator('[data-kd-sample-code]')).toHaveCount(0)
  })
})

test.describe('/ui component page: the code of each sample (#1205)', () => {
  test('a closed Code disclosure under each sample shows the generated tag, copy keys as t(); Copy puts it on the clipboard', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await openCatalog(page, 'c=UButton')
    const codes = button(page).locator('[data-kd-sample-code]')
    // one per theme matrix, one per state and content example; all closed on load
    await expect(codes).toHaveCount(9)
    await expect(button(page).locator('[data-kd-sample-code][open]')).toHaveCount(0)
    await expect(button(page).locator('[data-kd-code]')).toHaveCount(0)

    await button(page).getByText('Code of UButton disabled').click()
    const disabled = button(page).getByRole('region', { name: 'UButton disabled code' })
    await expect(disabled).toHaveText(`<UButton disabled>{{ t('common.save') }}</UButton>`)

    // the matrix lists one line per cell it shows, in the grid's order, shared slot included
    await button(page).getByText('Code of UButton matrix').click()
    const matrix = button(page).getByRole('region', { name: 'UButton matrix code' })
    await expect(matrix).toContainText(`<UButton color="error" variant="soft" size="md">{{ t('common.save') }}</UButton>`)
    const cells = await button(page).locator('[data-kd-sample^="UButton:matrix:"]').count()
    expect((await matrix.textContent())!.split('\n').filter(line => line.startsWith('<UButton'))).toHaveLength(cells)

    const disabledCode = codes.filter({ has: page.getByRole('region', { name: 'UButton disabled code' }) })
    await disabledCode.getByRole('button', { name: 'Copy' }).click()
    await expect(disabledCode.getByRole('button', { name: 'Copied' })).toBeVisible()
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(`<UButton disabled>{{ t('common.save') }}</UButton>`)
  })

  test('a long tag breaks one attribute and one object key per line; a longer line scrolls in its own box, never the page, at 390 px', async ({ page }) => {
    await openCatalog(page, 'c=TaskCard', { width: 390, height: 844 })
    const card = page.locator('#component-TaskCard')
    await card.locator('[data-kd-sample-code] summary').first().click()
    await expect(card.locator('[data-kd-code]').first()).toContainText('<TaskCard\n  :task="{\n    id: ')
    // a matrix line is longer than a phone's code box: the box scrolls, the page does not
    await openCatalog(page, 'c=UButton', { width: 390, height: 844 })
    await button(page).getByText('Code of UButton matrix').click()
    const matrix = button(page).getByRole('region', { name: 'UButton matrix code' })
    await expect(matrix).toBeVisible()
    expect(await matrix.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true)
    await page.evaluate(() => window.scrollTo(15, window.scrollY))
    expect(await page.evaluate(() => window.scrollX)).toBe(0)
  })
})

test.describe('/ui component pages: previews from fixtures (kd#127)', () => {
  test('a statistics part renders from the demo board through a fixture and names its screen', async ({ page }) => {
    await openCatalog(page, 'c=StatsTrendBars')
    const card = page.locator('#component-StatsTrendBars')
    // the tier is no detail any more (#1188 D1): the breadcrumb names it
    await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText('Feature parts')
    await expect(card.locator('[data-kd-sample="StatsTrendBars:variant:weeks"] > *').first()).toBeVisible()
    await expect(card.getByRole('link', { name: '/statistics' })).toBeVisible()
    await expect(card.getByTestId('catalog-sample-note')).toHaveCount(0)
  })

  test('a desktop data part renders from a data-folder fixture; its buttons write nothing (#1162)', async ({ page }) => {
    await openCatalog(page, 'c=DataStorageNotice')
    const card = page.locator('#component-DataStorageNotice')
    await expect(card.getByTestId('catalog-sample-note')).toHaveCount(0)
    const conflict = card.locator('[data-kd-sample="DataStorageNotice:variant:conflict"]')
    await expect(conflict.getByTestId('data-storage-notice')).toBeVisible()
    const before = await page.evaluate(() => Object.keys(window.localStorage).sort().map(key => [key, window.localStorage.getItem(key)]))
    // "Lösen" would open the app's one conflict modal: the sample's actions do nothing
    await conflict.getByRole('button').first().click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await openCatalog(page, 'c=DataBackupList')
    const list = page.locator('[data-kd-sample="DataBackupList:variant:list"]')
    await expect(list.getByTestId('data-backup-row')).toHaveCount(8)
    await list.getByTestId('data-backup-now').click()
    expect(await page.evaluate(() => Object.keys(window.localStorage).sort().map(key => [key, window.localStorage.getItem(key)]))).toEqual(before)
  })

  test('a whole page such as Board says why it has no live sample', async ({ page }) => {
    await openCatalog(page, 'c=Board')
    const card = page.locator('#component-Board')
    await expect(card.getByTestId('catalog-sample-note')).toContainText('No live sample')
    await expect(card.locator('[data-kd-sample]')).toHaveCount(0)
  })
})

test.describe('/ui phone-only part: BoardPageDots (#1171)', () => {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 800 }], ['mobile 390', { width: 390, height: 844 }]] as const) {
    test(`${label}: the tile and the page show the dots inside a captioned frame, not an empty box`, async ({ page }) => {
      await openCatalog(page, 'v=parts.board', viewport)
      const tile = page.locator('[data-kd-tile="BoardPageDots"]')
      await expect(tile).toBeVisible()
      // counts as covered: no skeleton and no marker
      await expect(tile.locator('[data-kd-skeleton]')).toHaveCount(0)
      await expect(tile.locator('[data-kd-no-sample-marker]')).toHaveCount(0)
      const frame = tile.locator('[data-kd-page-dots-frame]')
      await expect(frame.getByTestId('page-dots')).toBeVisible()
      await expect(frame.locator('.page-dot')).toHaveCount(3)
      await expect(frame).toContainText('Phone only')
      // the dots sit inside their frame, not at the window's top edge
      const [dots, box] = await Promise.all([frame.getByTestId('page-dots').boundingBox(), frame.boundingBox()])
      expect(dots!.y).toBeGreaterThanOrEqual(box!.y - 1)
      expect(dots!.y + dots!.height).toBeLessThanOrEqual(box!.y + box!.height + 1)

      await openCatalog(page, 'c=BoardPageDots', viewport)
      const card = page.locator('#component-BoardPageDots')
      await expect(card.getByTestId('catalog-sample-note')).toHaveCount(0)
      await expect(card.locator('[data-kd-page-dots-frame]').first()).toContainText('Phone only')
      await expect(card.locator('[data-kd-page-dots-frame] [data-testid="page-dots"]').first()).toBeVisible()
      await expect(card.locator('[data-kd-page-dots-frame] [data-active]')).not.toHaveCount(0)
    })
  }
})

test.describe('/ui one-page view: sections and texts', () => {
  test('sections carry their display titles in page order; every component is on the page', async ({ page }) => {
    test.slow() // the one-page view's ready wait is 30 s (#1293)
    await openCatalog(page, 'v=all')
    const part = page.locator('#components')
    // section titles only: a live sample may carry its own h3 (StatsOutliers, TaskDetailMetadata)
    const titles = await part.locator('h3').evaluateAll(els => els.filter(el => !el.closest('[data-kd-sample]')).map(el => el.textContent?.trim()))
    expect(titles).toEqual(['Input', 'Action', 'Navigation', 'Feedback', 'Overlay', 'Display', 'Layout'])
    await expect(part.locator('#component-UButton')).toContainText('The one button of the app')
    // the one-page view starts on the whole theme: it is what the fingerprint reads
    await expect(part.locator('[data-kd-sample^="UButton:matrix:"]')).toHaveCount(7 * 4 * 2)
  })
})

test.describe('/ui language toggle and viewport switch', () => {
  const sampleText = (page: Page) => page.locator('[data-kd-sample="UButton:matrix:primary/solid/md"]')

  test('de/en switches the sample copy, not the chrome, and is remembered like the app locale', async ({ page }) => {
    await openCatalog(page, 'c=UButton')
    await expect(sampleText(page)).toHaveText('Speichern')
    // the kit SegmentedChoice (#1152): one radio group, arrow keys move the choice
    const language = page.getByRole('banner').getByRole('radiogroup', { name: 'Sample language' })
    await language.getByRole('radio', { name: 'de' }).focus()
    await arrowRight(page)
    await expect(sampleText(page)).toHaveText('Save')
    await expect(button(page).locator('[data-kd-sample="UButton:content:icon-leading"]')).toContainText('Drop here to mark the task as done')
    // chrome stays English and unchanged
    await expect(button(page).getByRole('heading', { name: 'Usage' })).toBeVisible()
    await expect(language.getByRole('radio', { name: 'en' })).toBeChecked()
    expect(await page.evaluate(() => window.localStorage.getItem('kando-locale'))).toBe('en')

    await page.reload()
    await expectCatalogReady(page)
    await expect(sampleText(page)).toHaveText('Save')
    await language.getByRole('radio', { name: 'de' }).click()
    await expect(sampleText(page)).toHaveText('Speichern')
  })

  test('the viewport switch narrows the samples inside the sheet to 390 px, keeps it in the address and on every link (#1151, #1152)', async ({ page }) => {
    await openCatalog(page, 'c=UButton')
    // each part has its own frame; the theme matrix comes first
    const frame = button(page).locator('[data-kd-sample-frame]').first()
    const sheet = button(page).locator('[data-kd-component-sheet]')
    const sheetWidth = (await sheet.boundingBox())!.width
    expect((await frame.boundingBox())!.width).toBeGreaterThan(390)
    const viewport = page.getByRole('banner').getByRole('radiogroup', { name: 'Viewport' })
    await viewport.getByRole('radio', { name: 'Desktop' }).focus()
    await arrowRight(page)
    await expect(viewport.getByRole('radio', { name: '390 px' })).toBeChecked()
    await expect(page).toHaveURL(/vp=mobile/)
    await expect.poll(async () => (await frame.boundingBox())!.width).toBeLessThanOrEqual(390)
    // the samples narrow, the sheet keeps its width
    expect((await sheet.boundingBox())!.width).toBe(sheetWidth)

    // a reload and a shared link keep it
    await page.reload()
    await expectCatalogReady(page)
    await expect(page.getByRole('banner').getByRole('radio', { name: '390 px' })).toBeChecked()
    await expect.poll(async () => (await frame.boundingBox())!.width).toBeLessThanOrEqual(390)

    // every catalog link carries it: a neighbour, then the breadcrumb
    await page.getByRole('navigation', { name: 'Neighbours' }).getByRole('link').last().click()
    await expect(page).toHaveURL(/c=(?!UButton)[^&]+.*vp=mobile|vp=mobile.*c=(?!UButton)/)
    await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Action' }).click()
    await expect(page).toHaveURL(/v=kit\.action/)
    await expect(page).toHaveURL(/vp=mobile/)

    // Desktop drops it again
    await page.getByRole('banner').getByRole('radio', { name: 'Desktop' }).click()
    await expect(page).not.toHaveURL(/vp=/)
  })

  test('the docs lie flat, every sample sits on the one white sheet; an entry without samples has no sheet (#1151)', async ({ page }) => {
    await openCatalog(page, 'c=UButton')
    const sheet = button(page).locator('[data-kd-component-sheet]')
    await expect(sheet).toHaveCount(1)
    await expect(sheet.getByRole('heading', { level: 3 })).toHaveText(['Theme matrix', 'States', 'Content'])
    expect(await button(page).locator('[data-kd-sample]').count()).toBe(await sheet.locator('[data-kd-sample]').count())
    await expect(sheet.getByText('The one button of the app')).toHaveCount(0)
    // three parts in reading order (#1188): identity (name, description, details), the sheet, then Usage with Avoid under it
    await expect(button(page).getByRole('heading', { level: 2, name: 'UButton' })).toHaveCSS('font-family', /Figtree/)
    const order = await button(page).evaluate(card => ['[data-kd-component-description]', '[data-kd-component-details]', '[data-kd-component-sheet]', '[data-kd-component-usage]']
      .map(selector => card.querySelector(selector)!)
      .every((element, index, all) => index === 0 || Boolean(all[index - 1]!.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING)))
    expect(order).toBe(true)
    const usage = button(page).locator('[data-kd-component-usage]')
    await expect(usage.getByRole('heading')).toHaveText(['Usage', 'Avoid'])
    await expect(usage.getByRole('heading', { level: 4, name: 'Avoid' })).toBeVisible()
    // doc text (#1188): `- ` lines are a list, backticks are code
    await expect(usage.getByRole('list').first().getByRole('listitem')).toHaveCount(6) // the mount line and five bullets
    await expect(usage.locator('code', { hasText: /^square$/ })).toHaveCSS('font-family', /monospace|Menlo|SFMono/)
    await expect(sheet).toHaveCSS('background-color', 'rgb(255, 255, 255)')

    await openCatalog(page, 'c=Board')
    await expect(page.getByTestId('catalog-sample-note')).toBeVisible()
    await expect(page.locator('[data-kd-component-sheet]')).toHaveCount(0)
  })
})

test.describe('/ui one-page view: dev-tool acceptance', () => {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 800 }], ['mobile 390', { width: 390, height: 844 }]] as const) {
    test(`${label}: no serious axe violation outside the samples, no horizontal page scroll`, async ({ page }) => {
      // The one-page view is ~18 000 nodes and axe walks all of them, the excluded samples too (#1169: 6-12 s here, 17-24 s with CPU throttling 4, 36-42 s on a CI runner, over the 30 s default)
      test.slow()
      await openCatalog(page, 'v=all', viewport)
      // The samples are the app's own components: their contrast is the app's design, judged where the app is (a11y.spec.ts), and
      // a matrix shows every colour role on purpose. The catalog's chrome is held to AA here.
      // Legacy mode runs `axe.run` in the page. The default (`runPartial` + `finishRun` in a second page) serialises the partial result of every
      // node first, which cost 25-40 % of the scan here (measured, #1169); this page has no cross-origin frame, the one thing legacy mode cannot see.
      const results = await new AxeBuilder({ page }).setLegacyMode(true).withTags(WCAG_TAGS).exclude('[data-kd-sample]').analyze()
      const blocking = results.violations.filter(v => v.impact === 'serious' || v.impact === 'critical')
      expect(blocking.map(v => `${v.id}: ${v.nodes.slice(0, 3).map(n => `${n.target.join(' ')} (${[...n.any, ...n.all, ...n.none].flatMap(c => c.relatedNodes ?? []).slice(0, 2).map(r => r.html.slice(0, 120)).join(' ; ')})`).join(' | ')}`)).toEqual([])
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    })
  }

  // #976: the header is a container query container (#968, `container-type: inline-size`), whose width never comes from its content: in a
  // shrink-wrapped sample wrapper it collapsed to 0 px, the title hung out of it and overflowed the page by a pixel on Linux fonts.
  test('the BoardColumnHeader samples stand in a column-wide frame, not collapsed, and inside the page at 390', async ({ page }) => {
    await openCatalog(page, 'c=BoardColumnHeader', { width: 390, height: 844 })
    const sample = page.locator('[data-kd-sample="BoardColumnHeader:variant:s0-add"]')
    await expect(sample).toBeAttached()
    const header = sample.locator('.column-header')
    expect((await header.boundingBox())!.width).toBeGreaterThan(300)
    const add = sample.getByRole('button')
    const addBox = (await add.boundingBox())!
    expect(addBox.x + addBox.width).toBeLessThanOrEqual(390 - 16 + 0.5)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  })

  test('a matrix scrolls inside its own keyboard-focusable region, never the page', async ({ page }) => {
    await openCatalog(page, 'c=UButton', { width: 390, height: 844 })
    await values(page).getByRole('button', { name: 'Whole theme' }).click()
    const region = button(page).getByRole('region', { name: 'UButton size md samples' })
    await region.focus()
    await expect(region).toBeFocused()
    expect(await region.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true)
  })
})

// kd#213: a list is portalled out of its sample, so neither the fingerprint (the sample's root) nor a baseline sees its
// rows. In slice 1b the `lg` row of a USelect dropped from 36 to 34.2 px with the interface line height and no check moved.
test.describe('/ui open lists', () => {
  test('USelect: an option row of the open list is 36 px high, like the field', async ({ page }) => {
    await openCatalog(page, 'c=USelect')
    await page.locator('[data-kd-sample="USelect:matrix:lg"]').getByRole('combobox').click()
    const option = page.getByRole('option').first()
    await expect(option).toBeVisible()
    // the layout height: the list scales in, so a bounding box is short while it opens
    expect(await option.evaluate(el => (el as HTMLElement).offsetHeight)).toBe(36) // `min-h-9` in the `select` theme
  })
})

// #1154: menus, popovers and dialogs render open on a sample stage inside the sheet, and nothing on them acts
test.describe('/ui overlays on a sample stage', () => {
  const stageOf = (page: Page, sample: string) => page.locator(`[data-kd-sample="${sample}"] [data-kd-stage]`)

  /** The overlay's content sits inside its stage's box and the stage inside the white sheet; the page stays usable. */
  async function expectContained(page: Page, sample: string) {
    const stage = stageOf(page, sample)
    await expect(stage).toHaveAttribute('data-kd-stage-open', '')
    const content = stage.locator('[data-kd-stage-portal] [data-slot="content"]').first()
    await expect(content).toBeVisible()
    // in the sheet's DOM, not under body
    expect(await content.evaluate(el => !!el.closest('[data-kd-component-sheet]'))).toBe(true)
    // scrollIntoView is held by the sample scroll guard: scroll the page itself
    await stage.evaluate(el => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 80))
    await expect.poll(async () => {
      const [s, c] = [(await stage.boundingBox())!, (await content.boundingBox())!]
      return c.x >= s.x - 0.5 && c.y >= s.y - 0.5 && c.x + c.width <= s.x + s.width + 0.5 && c.y + c.height <= s.y + s.height + 0.5
    }).toBe(true)
  }

  async function expectPageFree(page: Page) {
    expect(await page.evaluate(() => {
      const body = getComputedStyle(document.body)
      return {
        pointerEvents: body.pointerEvents,
        overflow: body.overflow,
        hidden: Array.from(document.body.children).filter(el => el.getAttribute('aria-hidden') === 'true' && !el.matches('script, style, [data-kd-stage-scrim]')).length,
      }
    })).toEqual({ pointerEvents: 'auto', overflow: 'visible', hidden: 0 })
  }

  for (const [label, viewport] of [['desktop', { width: 1280, height: 800 }], ['390', { width: 390, height: 844 }]] as const) {
    test(`${label}: a context menu and a dialog open inside their stage, in the sheet; the page keeps its scroll and pointer`, async ({ page }) => {
      await openCatalog(page, 'c=TaskCardContextMenu', viewport)
      for (const id of ['open', 'done', 'tap']) await expectContained(page, `TaskCardContextMenu:variant:${id}`)
      await expectPageFree(page)
      await openCatalog(page, 'c=AppDialog', viewport)
      for (const id of ['sm', 'md', 'lg']) await expectContained(page, `AppDialog:variant:${id}`)
      await expectPageFree(page)
      // #1162: a data modal from its data-folder fixture, both conflict forms
      await openCatalog(page, 'c=DataConflictModal', viewport)
      for (const id of ['both', 'reload', 'lacks-mine']) await expectContained(page, `DataConflictModal:variant:${id}`)
      await expect(stageOf(page, 'DataConflictModal:variant:both').getByTestId('data-conflict-theirs')).toContainText('44')
      await expectPageFree(page)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    })
  }

  test('the tap example of the card menu opens the reduced list, the right-click examples the full one (#1303)', async ({ page }) => {
    await openCatalog(page, 'c=TaskCardContextMenu')
    const items = async (id: string) => {
      const stage = stageOf(page, `TaskCardContextMenu:variant:${id}`)
      await expect(stage).toHaveAttribute('data-kd-stage-open', '')
      return stage.locator('[data-kd-stage-portal] [role="menuitem"]').allInnerTexts()
    }
    const tap = await items('tap')
    expect(tap.some(label => label.includes('Details öffnen'))).toBe(true)
    expect(tap.some(label => label.includes('Jetzt'))).toBe(true)
    expect(tap.some(label => label.includes('Priorität'))).toBe(false)
    expect(tap.some(label => label.includes('Titel kopieren'))).toBe(false)
    for (const id of ['open', 'done']) {
      const full = await items(id)
      expect(full.some(label => label.includes('Priorität'))).toBe(true)
      expect(full.length).toBeGreaterThan(tap.length)
    }
  })

  test('a menu item and a dialog button close the overlay without acting; it opens again after a beat', async ({ page }) => {
    await openCatalog(page, 'c=TaskCardContextMenu')
    const menu = stageOf(page, 'TaskCardContextMenu:variant:open')
    await expect(menu).toHaveAttribute('data-kd-stage-open', '')
    const before = await page.evaluate(() => [window.localStorage.getItem('tasks-store'), window.localStorage.getItem('board-store')])
    await menu.getByRole('menuitem').first().click()
    await expect(menu).not.toHaveAttribute('data-kd-stage-open')
    await expect(menu).toHaveAttribute('data-kd-stage-open', '', { timeout: 4000 })
    // no item ran: the app's own tasks and board are as they were (the menu's items write the tasks store)
    expect(await page.evaluate(() => [window.localStorage.getItem('tasks-store'), window.localStorage.getItem('board-store')])).toEqual(before)

    await openCatalog(page, 'c=AppDialog')
    const dialog = stageOf(page, 'AppDialog:variant:sm')
    await expect(dialog).toHaveAttribute('data-kd-stage-open', '')
    await dialog.locator('[data-kd-stage-portal] [data-slot="content"] [data-slot="footer"] button').last().click()
    await expect(dialog).not.toHaveAttribute('data-kd-stage-open')
    await expect(dialog).toHaveAttribute('data-kd-stage-open', '', { timeout: 4000 })
    await expect(page).toHaveURL(/c=AppDialog/)
  })

  // #1164: the moments that cover the board, from fixtures through the module-state seam; none of them reaches the running app
  for (const [label, viewport] of [['desktop', { width: 1280, height: 1600 }], ['390', { width: 390, height: 1600 }]] as const) {
    test(`${label}: the board's covering moments open inside their stages and leave the app as it was (#1164)`, async ({ page }) => {
      const vp = label === '390' ? '&vp=mobile' : ''
      const stored = () => page.evaluate(() => Object.keys(window.localStorage).sort().map(key => [key, window.localStorage.getItem(key)]))
      const insideStages = (selector: string) => page.evaluate(sel => Array.from(document.querySelectorAll(sel)).every(el => !!el.closest('[data-kd-stage]')), selector)

      await openCatalog(page, `c=FocusOverlay${vp}`, viewport)
      const before = await stored()
      for (const id of ['mouse', 'touch']) {
        const stage = stageOf(page, `FocusOverlay:variant:${id}`)
        await expect(stage).toHaveAttribute('data-kd-stage-open', '')
        const overlay = stage.getByTestId('focus-overlay')
        await expect(overlay).toHaveClass(/is-on/)
        // the pool stands at this sample's own Jetzt card, not at the other sample's
        await expect.poll(() => overlay.evaluate((el) => {
          const card = el.parentElement!.querySelector('#column-progress .task[data-current]')!.getBoundingClientRect()
          const box = el.getBoundingClientRect()
          const style = getComputedStyle(el)
          const [x, y] = [parseFloat(style.getPropertyValue('--fx')) + box.left, parseFloat(style.getPropertyValue('--fy')) + box.top]
          return x > card.left && x < card.right && y > card.top && y < card.bottom
        })).toBe(true)
      }

      await openCatalog(page, `c=CommandPalette${vp}`, viewport)
      for (const id of ['board', 'card']) {
        const stage = stageOf(page, `CommandPalette:variant:${id}`)
        await expect(stage).toHaveAttribute('data-kd-stage-open', '')
        await expect(stage.locator('[data-kd-stage-portal] [role="dialog"]').getByRole('listbox')).toBeVisible()
      }
      // the card's actions come first in its palette; the board's has none
      await expect(stageOf(page, 'CommandPalette:variant:card').locator('[role="group"]').first()).toContainText(/Verschieben|Move/)
      // the app's own palette stays closed: every dialog on the page is a staged one
      expect(await insideStages('[role="dialog"]')).toBe(true)
      await stageOf(page, 'CommandPalette:variant:card').getByRole('option').first().click()
      await expect(page).toHaveURL(/c=CommandPalette/)

      await openCatalog(page, `c=NewDayRecap${vp}`, viewport)
      for (const id of ['both', 'all-done']) await expect(stageOf(page, `NewDayRecap:variant:${id}`).getByTestId('new-day-recap')).toBeVisible()
      await expect(page.locator('#recap-stage-host > *')).toHaveCount(0)
      expect(await page.evaluate(() => document.documentElement.hasAttribute('data-recap-stage'))).toBe(false)
      await stageOf(page, 'NewDayRecap:variant:both').getByTestId('recap-continue').click()
      await expect(page).toHaveURL(/c=NewDayRecap/)

      await openCatalog(page, `c=ToastLayer${vp}`, viewport)
      for (const id of ['undo', 'error']) {
        const toast = stageOf(page, `ToastLayer:variant:${id}`).locator('[role="dialog"] [data-toast-layer] [data-slot="viewport"] > li')
        await expect(toast).toBeVisible()
      }
      // the app's toaster stayed in <body> with no toast: every toast viewport on the page is a staged one
      expect(await insideStages('[data-slot="viewport"] > li')).toBe(true)

      await openCatalog(page, `c=NewCardFlow${vp}`, viewport)
      await expect(page.getByTestId('new-card-flow')).toHaveCount(4)
      await expect(stageOf(page, 'NewCardFlow:variant:topic').locator('[data-kd-stage-portal] [role="option"]').first()).toBeVisible()
      await expect(stageOf(page, 'NewCardFlow:variant:timebox-list').getByTestId('new-card-more-list')).toBeVisible()
      // the create button never creates: the stage holds the click, the start state stores nothing
      await stageOf(page, 'NewCardFlow:variant:title').getByTestId('new-card-confirm-title').click()

      await openCatalog(page, `c=AddTargetSwitch${vp}`, viewport)
      for (const [id, n] of [['two', 2], ['attention', 2]] as const) {
        await expect(stageOf(page, `AddTargetSwitch:variant:${id}`).locator('[data-kd-stage-portal] [role="option"]')).toHaveCount(n)
      }
      expect(await stored()).toEqual(before)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    })
  }

  // #1165: the feedback tool and the app bar, from fixtures through the module-state seam; none of them reaches the running app
  for (const [label, viewport] of [['desktop', { width: 1280, height: 1600 }], ['390', { width: 390, height: 1600 }]] as const) {
    test(`${label}: the feedback dialog, annotator, picker bar and app bar render from fixtures and send, pick and navigate nothing (#1165)`, async ({ page }) => {
      const vp = label === '390' ? '&vp=mobile' : ''
      const stored = () => page.evaluate(() => Object.keys(window.localStorage).sort().map(key => [key, window.localStorage.getItem(key)]))
      const insideStages = (selector: string) => page.evaluate(sel => Array.from(document.querySelectorAll(sel)).every(el => !!el.closest('[data-kd-stage]')), selector)
      const requests: string[] = []
      page.on('request', request => { if (/\/api\/feedback|api\.github\.com/.test(request.url())) requests.push(request.url()) })

      await openCatalog(page, `c=FeedbackDialog${vp}`, viewport)
      const before = await stored()
      for (const id of ['form', 'form-empty', 'annotate', 'review-relay', 'review-owner', 'review-browser', 'send-problem']) {
        await expect(stageOf(page, `FeedbackDialog:variant:${id}`)).toHaveAttribute('data-kd-stage-open', '')
      }
      // the draft is the fixture's: a title, the picked element and the screenshot thumbnail; the empty form has none of them
      const form = stageOf(page, 'FeedbackDialog:variant:form')
      await expect(form.getByTestId('feedback-title')).toHaveValue(/Karte springt/)
      await expect(form.getByTestId('feedback-element')).toBeVisible()
      await expect(form.getByTestId('feedback-screenshot-thumb')).toBeVisible()
      const empty = stageOf(page, 'FeedbackDialog:variant:form-empty')
      await expect(empty.getByTestId('feedback-title')).toHaveValue('')
      await expect(empty.getByTestId('feedback-next')).toBeDisabled()
      await expect(empty.getByTestId('feedback-add-screenshot')).toBeVisible()
      // the annotate step draws the screenshot on a canvas with its marks
      const annotate = stageOf(page, 'FeedbackDialog:variant:annotate')
      await expect(annotate.getByTestId('annotate-canvas')).toBeVisible()
      await expect(annotate.getByTestId('annotate-undo')).toBeEnabled()
      // the relay review holds the send back until the consent box is ticked; a tick is the sample's own
      const relay = stageOf(page, 'FeedbackDialog:variant:review-relay')
      await expect(relay.getByTestId('feedback-retention-notice')).toBeVisible()
      await expect(relay.getByTestId('feedback-send-relay')).toBeDisabled()
      await expect(stageOf(page, 'FeedbackDialog:variant:review-owner').getByTestId('feedback-send')).toBeVisible()
      await expect(stageOf(page, 'FeedbackDialog:variant:review-browser').getByTestId('feedback-open-browser')).toBeVisible()
      await expect(stageOf(page, 'FeedbackDialog:variant:send-problem').getByTestId('feedback-problem')).toBeVisible()
      // the point of a tall review lies below the fold of the dialog body: the stage scrolls it into view (the consent box, the send error)
      for (const [id, testId] of [['review-relay', 'feedback-consent'], ['send-problem', 'feedback-problem']] as const) {
        const stage = stageOf(page, `FeedbackDialog:variant:${id}`)
        await expect.poll(async () => {
          const [body, point] = [await stage.locator('[data-slot="body"]').boundingBox(), await stage.getByTestId(testId).boundingBox()]
          return !!body && !!point && point.y >= body.y - 1 && point.y + point.height <= body.y + body.height + 1
        }).toBe(true)
      }
      // a dialog on the page is a staged one: the app's own feedback dialog stays closed
      expect(await insideStages('[role="dialog"]')).toBe(true)
      // "Zurück" of the review only closes the example, which reopens: no step changes, nothing is sent
      await stageOf(page, 'FeedbackDialog:variant:review-owner').getByTestId('feedback-send').click()
      await expect(stageOf(page, 'FeedbackDialog:variant:review-owner')).not.toHaveAttribute('data-kd-stage-open')
      await expect(stageOf(page, 'FeedbackDialog:variant:review-owner')).toHaveAttribute('data-kd-stage-open', '', { timeout: 4000 })
      await expect(page).toHaveURL(/c=FeedbackDialog/)

      await openCatalog(page, `c=FeedbackAnnotator${vp}`, viewport)
      const annotator = page.locator('[data-kd-sample="FeedbackAnnotator:variant:marked"]')
      const canvas = annotator.getByTestId('annotate-canvas')
      await expect(canvas).toBeVisible()
      // the fixture screenshot carries two marks: a rectangle (red-ish stroke) and a redaction (ink)
      await expect.poll(() => canvas.evaluate((el) => {
        const c = el as HTMLCanvasElement
        const data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
        let ink = 0
        for (let i = 0; i < data.length; i += 4) if (data[i]! < 40 && data[i + 1]! < 40 && data[i + 2]! < 40) ink++
        return ink > 1000
      })).toBe(true)
      // a mark drawn by hand joins the sample's marks and takes the undo with it; clearing leaves the screenshot
      const box = (await canvas.boundingBox())!
      await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.1)
      await page.mouse.down()
      await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3, { steps: 4 })
      await page.mouse.up()
      await expect(canvas).toHaveAttribute('aria-label', /3/)
      await annotator.getByTestId('annotate-clear').click()
      await expect(annotator.getByTestId('annotate-undo')).toBeDisabled()
      await expect(canvas).toBeVisible()

      await openCatalog(page, `c=ElementPickerBar${vp}`, viewport)
      const withCandidate = stageOf(page, 'ElementPickerBar:variant:candidate')
      await expect(withCandidate.getByTestId('element-picker-bar')).toBeVisible()
      const [stageBox, outline] = [(await withCandidate.boundingBox())!, (await withCandidate.getByTestId('element-picker-outline').boundingBox())!]
      expect(outline.x).toBeGreaterThanOrEqual(stageBox.x)
      expect(outline.y).toBeGreaterThanOrEqual(stageBox.y)
      expect(outline.x + outline.width).toBeLessThanOrEqual(stageBox.x + stageBox.width + 0.5)
      await expect(withCandidate.getByTestId('element-picker-chip')).toHaveText('TaskCard')
      await expect(stageOf(page, 'ElementPickerBar:variant:no-candidate').getByTestId('element-picker-outline')).toHaveCount(0)
      // the picker of the page is not running: no crosshair over the catalog, and a click on the page is not swallowed
      expect(await page.evaluate(() => document.documentElement.classList.contains('kando-picking'))).toBe(false)
      const swallowed = await page.evaluate(() => {
        const click = new MouseEvent('click', { bubbles: true, cancelable: true })
        document.body.dispatchEvent(click)
        return click.defaultPrevented
      })
      expect(swallowed).toBe(false)

      await openCatalog(page, `c=AppNav${vp}`, viewport)
      const nav = (id: string) => page.locator(`[data-kd-sample="AppNav:variant:${id}"]`)
      for (const id of ['board', 'statistics', 'third-segment', 'problem', 'recap']) await expect(nav(id).getByTestId('app-nav')).toBeVisible()
      await expect(nav('board').getByTestId('app-nav-place-board')).toHaveAttribute('aria-current', 'page')
      await expect(nav('statistics').getByTestId('app-nav-place-statistics')).toHaveAttribute('aria-current', 'page')
      await expect(nav('third-segment').getByTestId('app-nav-place-more')).toHaveAttribute('aria-current', 'page')
      await expect(nav('recap').getByTestId('app-nav-place-recap')).toHaveAttribute('aria-current', 'page')
      await expect(nav('recap').getByTestId('app-nav-place-board')).toHaveCount(0)
      // the problem dot: ⋯ is named for it, and only in that example
      await expect(nav('problem').getByTestId('app-nav-more')).toHaveAttribute('aria-label', /problem/i)
      await expect(nav('board').getByTestId('app-nav-more')).not.toHaveAttribute('aria-label', /problem/i)
      // the bar sits at the top of its frame on desktop and at the bottom of it in the phone form (a 390 px window)
      const frame = (await nav('board').locator('[data-kd-app-nav-frame]').boundingBox())!
      const bar = (await nav('board').getByTestId('app-nav-pill').boundingBox())!
      if (label === '390') expect(frame.y + frame.height - (bar.y + bar.height)).toBeLessThan(24)
      else expect(bar.y - frame.y).toBeLessThan(24)
      // every link and button does nothing: the address stays and the Mehr panel never opens; nothing else of the page is an app bar
      await nav('statistics').getByTestId('app-nav-place-board').click()
      await nav('statistics').getByTestId('app-nav-more').click()
      await expect(page).toHaveURL(/c=AppNav/)
      await expect(page.getByTestId('more-panel')).toHaveCount(0)
      await expect(page.getByTestId('app-nav')).toHaveCount(5)

      expect(requests).toEqual([])
      expect(await stored()).toEqual(before)
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    })
  }

  test('the 390 px choice shows the phone form: the task sheet is a drawer from the stage bottom', async ({ page }) => {
    await openCatalog(page, 'c=TaskSheet&vp=mobile')
    const stage = stageOf(page, 'TaskSheet:variant:add')
    await expectContained(page, 'TaskSheet:variant:add')
    const drawer = stage.locator('[data-kd-stage-portal] [data-vaul-drawer]')
    await expect(drawer).toBeVisible()
    const [s, d] = [(await stage.boundingBox())!, (await drawer.boundingBox())!]
    expect(Math.abs(s.y + s.height - (d.y + d.height))).toBeLessThanOrEqual(1)
  })
})

// #1163: the update and What's new dialogs, the GitHub token row and the Notion setup flow render from fixtures
test.describe('/ui update dialogs, GitHub token row and Notion setup flow', () => {
  const stageOf = (page: Page, sample: string) => page.locator(`[data-kd-sample="${sample}"] [data-kd-stage]`)
  const notionRequests = (page: Page) => {
    const urls: string[] = []
    page.on('request', request => { if (/\/api\/notion|api\.notion\.com/.test(request.url())) urls.push(request.url()) })
    return urls
  }

  for (const [label, viewport] of [['desktop', { width: 1280, height: 800 }], ['390', { width: 390, height: 844 }]] as const) {
    test(`${label}: UpdateDialog and WhatsNewDialog open on the window stage in their states`, async ({ page }) => {
      await openCatalog(page, 'c=UpdateDialog', viewport)
      const content = (sample: string) => stageOf(page, sample).locator('[data-kd-stage-portal] [data-slot="content"]')
      await expect(stageOf(page, 'UpdateDialog:variant:available')).toHaveAttribute('data-kd-stage-open', '')
      await expect(content('UpdateDialog:variant:available').getByTestId('update-notes')).toContainText(/Ruhigere Leiste|Calmer bar/)
      await expect(content('UpdateDialog:variant:no-notes').getByTestId('update-current')).toContainText('0.26.0')
      // installing: the percent is on the button and the dialog cannot be closed (no close button)
      await expect(content('UpdateDialog:variant:installing').getByTestId('update-install')).toContainText('42')
      await expect(content('UpdateDialog:variant:installing').getByTestId('update-install')).toBeDisabled()
      await expect(content('UpdateDialog:variant:install-failed').getByTestId('update-error')).toBeVisible()
      await expect(content('UpdateDialog:variant:data-blocked').getByTestId('update-open-data')).toBeVisible()
      await expect(page.locator('[data-kd-sample^="UpdateDialog:"] [data-kd-stage-portal] [data-slot="content"]')).toHaveCount(5)

      await openCatalog(page, 'c=WhatsNewDialog', viewport)
      await expect(stageOf(page, 'WhatsNewDialog:variant:two-versions')).toHaveAttribute('data-kd-stage-open', '')
      await expect(content('WhatsNewDialog:variant:two-versions').locator('section')).toHaveCount(2)
      await expect(content('WhatsNewDialog:variant:empty').locator('section')).toHaveCount(0)
      // the sample's notes are fixture text, never the bundled release notes
      await expect(content('WhatsNewDialog:variant:two-versions')).toContainText('0.27.0')
    })
  }

  test('a dialog button only closes and reopens the example: no update starts and nothing is stored', async ({ page }) => {
    await openCatalog(page, 'c=UpdateDialog')
    const before = await page.evaluate(() => Object.keys(window.localStorage).sort().map(key => [key, window.localStorage.getItem(key)]))
    const stage = stageOf(page, 'UpdateDialog:variant:available')
    await expect(stage).toHaveAttribute('data-kd-stage-open', '')
    await stage.locator('[data-kd-stage-portal] [data-slot="content"]').getByTestId('update-install').click()
    await expect(stage).not.toHaveAttribute('data-kd-stage-open')
    await expect(stage).toHaveAttribute('data-kd-stage-open', '', { timeout: 4000 })
    await expect(stage.locator('[data-kd-stage-portal] [data-slot="content"]').getByTestId('update-install')).toBeEnabled()

    await openCatalog(page, 'c=WhatsNewDialog')
    const whatsNew = stageOf(page, 'WhatsNewDialog:variant:two-versions')
    await whatsNew.locator('[data-kd-stage-portal] [data-slot="content"]').getByTestId('whats-new-close').click()
    await expect(whatsNew).not.toHaveAttribute('data-kd-stage-open')
    await expect(whatsNew).toHaveAttribute('data-kd-stage-open', '', { timeout: 4000 })
    // the app's last-seen version and everything else in storage is as it was
    expect(await page.evaluate(() => Object.keys(window.localStorage).sort().map(key => [key, window.localStorage.getItem(key)]))).toEqual(before)
  })

  test('GithubTokenRow shows a stored token, no token and an invalid token from fixtures; its buttons change nothing', async ({ page }) => {
    await openCatalog(page, 'c=GithubTokenRow')
    const card = page.locator('#component-GithubTokenRow')
    await expect(card.getByTestId('catalog-sample-note')).toHaveCount(0)
    const sample = (id: string) => card.locator(`[data-kd-sample="GithubTokenRow:variant:${id}"]`)
    await expect(sample('stored').getByTestId('github-token-saved')).toContainText('4f2a')
    await expect(sample('empty').getByTestId('github-token-empty')).toBeVisible()
    await expect(sample('rejected').getByTestId('github-token-rejected')).toContainText('4f2a')
    await expect(sample('feedback').getByTestId('github-token-saved')).toBeVisible()
    // "Löschen" would start the Keychain delete behind an undo toast; "Testen" would ask GitHub
    await sample('stored').getByRole('button', { name: /Löschen|Remove/ }).click()
    await sample('stored').getByRole('button', { name: /Test|Testen/ }).click()
    await expect(sample('stored').getByTestId('github-token-saved')).toContainText('4f2a')
    await expect(page.locator('[data-slot="viewport"]').getByText(/gelöscht|removed/)).toHaveCount(0)
  })

  test('the Notion setup shows one example per reachable step and the broken repair; no request reaches Notion', async ({ page }) => {
    const requests = notionRequests(page)
    await openCatalog(page, 'c=NotionSetupFlow')
    const flow = (id: string) => page.locator(`[data-kd-sample="NotionSetupFlow:variant:${id}"]`)
    await expect(flow('intro').getByTestId('notion-setup-flow')).toBeVisible()
    await expect(flow('token').locator('#notionToken')).toBeVisible()
    // the broken connection: the repair notice on the token step
    await expect(flow('token-broken').getByText(/no longer valid|nicht mehr gültig/i)).toBeVisible()
    // database and mapping steps: the rail marks the step, the content comes from the fixture client
    await expect(flow('database').getByRole('combobox')).toContainText('Aufgaben')
    await expect(flow('mapping').getByRole('combobox').first()).toContainText('Name')
    // Weiter on the intro would move to the token step: the sample's buttons do nothing
    await flow('intro').getByTestId('wizard-proceed').click()
    await expect(flow('intro').locator('#notionToken')).toBeHidden()

    await openCatalog(page, 'c=WizardController')
    const wizard = (id: string) => page.locator(`[data-kd-sample="WizardController:variant:${id}"]`)
    await expect(wizard('token').locator('#notionToken')).toBeVisible()
    await expect(wizard('token-broken').locator('#notionToken')).toBeVisible()
    await expect(wizard('database').getByRole('combobox')).toContainText('Aufgaben')
    await expect(wizard('mapping').getByRole('combobox').first()).toContainText('Name')
    // the overview tiles of these entries show the sample, never a word
    await openCatalog(page, '')
    for (const name of ['UpdateDialog', 'WhatsNewDialog', 'GithubTokenRow', 'WizardController', 'NotionSetupFlow']) {
      await expect(page.locator(`[data-kd-tile="${name}"] [data-kd-preview]`), name).toHaveCount(1)
    }
    expect(requests).toEqual([])
  })
})

// #1155: the board's list items, the timebox nudge, the completion burst and the calendar render live on /ui
test.describe('/ui samples that need the board host or a fixed date (#1155)', () => {
  test('BoardColumnItem shows a card, a collapsed stack, an expanded stack header and a deleted-card gap', async ({ page }) => {
    await openCatalog(page, 'c=BoardColumnItem')
    const sample = (id: string) => page.locator(`[data-kd-sample="BoardColumnItem:variant:${id}"]`)
    await expect(sample('card').locator('.task')).toBeVisible()
    await expect(sample('stack').locator('.task-stack')).toBeVisible()
    await expect(sample('stack-header').getByRole('button', { name: /schließen/ })).toBeVisible()
    await expect(sample('gap').getByRole('button', { name: /Rückgängig/ })).toBeVisible()
    await expect(page.getByTestId('catalog-sample-note')).toHaveCount(0)
  })

  test('TaskTimeboxNudge lays its layer over a fixture card; an answer ends it in the throwaway board only, and it asks again', async ({ page }) => {
    await openCatalog(page, 'c=TaskTimeboxNudge')
    const sample = page.locator('[data-kd-sample="TaskTimeboxNudge:variant:over-card"]')
    const layer = sample.getByRole('group', { name: /Timebox/ })
    await expect(layer).toBeVisible()
    const [card, box] = [(await sample.locator('.task').boundingBox())!, (await layer.boundingBox())!]
    expect(Math.abs(card.width - box.width)).toBeLessThanOrEqual(1)
    expect(Math.abs(card.height - box.height)).toBeLessThanOrEqual(1)
    const before = await page.evaluate(() => [window.localStorage.getItem('tasks-store'), window.localStorage.getItem('board-store')])
    await layer.getByRole('button', { name: '15 min' }).click()
    // the layer leaves with the answer and comes back after it: the sample can be tried out again, with another chip (the picked one is reset)
    await expect(layer.getByRole('button', { name: '15 min' })).not.toHaveClass(/is-picked/)
    await layer.getByRole('button', { name: '30 min' }).click()
    await expect(layer.getByRole('button', { name: '60 min' })).toBeVisible()
    await layer.getByRole('button', { name: '60 min' }).click()
    await expect(layer.getByRole('button', { name: '15 min' })).toBeVisible()
    expect(await page.evaluate(() => [window.localStorage.getItem('tasks-store'), window.localStorage.getItem('board-store')])).toEqual(before)
    // the countdown is held: the layer is still there after its 8 s would have run out
    await expect(layer.locator('.nudge__bar')).toHaveCSS('animation-play-state', 'paused')
  })

  test('TaskCompletionBurst plays over a fixture card and again on Replay; it is outside the fingerprint and inside the page', async ({ page }) => {
    await openCatalog(page, 'c=TaskCompletionBurst')
    const sample = page.locator('[data-kd-motion="TaskCompletionBurst:variant:replay"]')
    await expect(sample.locator('.task')).toBeVisible()
    await expect(page.locator('[data-kd-sample^="TaskCompletionBurst"]')).toHaveCount(0)
    const first = await sample.locator('.completion-burst').elementHandle()
    await sample.getByRole('button', { name: 'Replay' }).click()
    // a new burst was mounted over the card (the old element is gone), clipped by its frame
    await expect.poll(async () => first && (await first.evaluate(el => el.isConnected))).toBe(false)
    await expect(sample.locator('.completion-burst__piece')).toHaveCount(40)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
    await expect(sample.locator('[data-kd-scene-clip]')).toHaveCSS('overflow', 'clip')
  })

  test('UCalendar shows the fixed month of FIXTURE_NOW with a selected day, never the real today', async ({ page }) => {
    await openCatalog(page, 'c=UCalendar')
    const sample = page.locator('[data-kd-sample="UCalendar:variant:month"]')
    await expect(sample).toContainText('November 2026')
    await expect(sample.locator('[data-selected]')).toHaveCount(1)
    await expect(sample.locator('[data-today]')).toHaveCount(0)
    // no fixed sixth week (the entry's `fixedWeeks: false`): the days of the next month shown are its first week at most, so the real today never appears
  })
})

test.describe('/ui style fingerprint', () => {
  test('the computed styles of every sample match tests/e2e/snapshots/ui-catalog/', async ({ page }, testInfo) => {
    test.slow() // the one-page view's ready wait is 30 s (#1293)
    // the one-page view: every sample of every entry, the whole theme of each library matrix
    await openCatalog(page, 'v=all')
    // Transitions would move a sample mid-way to its resting style
    await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' })
    await page.evaluate(() => document.fonts.ready)
    // every staged overlay is open (a context menu opens a frame after its stage mounts)
    await expect.poll(() => page.locator('[data-kd-sample] [data-kd-stage]:not([data-kd-stage-open])').count()).toBe(0)

    const actual = await page.evaluate((properties) => {
      const result: Record<string, Record<string, string>> = {}
      const duplicates: string[] = []
      for (const wrapper of Array.from(document.querySelectorAll<HTMLElement>('[data-kd-sample]'))) {
        const key = wrapper.dataset.kdSample!
        // A staged overlay (#1154): the overlay's own content element (portalled into the stage, or inline for a mounted panel), never the stage
        const stage = wrapper.querySelector<HTMLElement>('[data-kd-stage]')
        const staged = stage && (stage.querySelector<HTMLElement>('[data-kd-stage-portal] [data-slot="content"]') ?? stage.querySelector<HTMLElement>('[data-kd-stage-inline]')?.firstElementChild as HTMLElement | null)
        // A hosted sample (#77): the component sits inside the host's frame; the frame is not what the sample shows
        const frame = wrapper.querySelector<HTMLElement>('[data-kd-board-host]')
        // A scene (#1155): the layer over its card, never the frame around them
        const layer = wrapper.querySelector<HTMLElement>('[data-kd-scene-layer]')?.firstElementChild as HTMLElement | null | undefined
        const element = stage ? staged ?? null : layer ?? (frame ?? wrapper).firstElementChild as HTMLElement | null
        if (!element) throw new Error(`${key} rendered nothing`)
        if (key in result) duplicates.push(key)
        // A focus ring exists only while the element has focus
        if (wrapper.dataset.kdState === 'focus') element.focus()
        const style = getComputedStyle(element)
        // font-family: the first family only; the fallback list Nuxt Fonts appends is long and says nothing the first one does not
        // outline-style `auto` is the browser's own focus ring: its colour and width come from the OS accent, so they differ between macOS and Linux and are not recorded
        const uaRing = style.getPropertyValue('outline-style') === 'auto'
        result[key] = Object.fromEntries(properties.map(property => [property, property === 'font-family' ? style.getPropertyValue(property).split(',')[0]!.trim() : uaRing && (property === 'outline-color' || property === 'outline-width') ? 'ua-default' : style.getPropertyValue(property)]))
        if (wrapper.dataset.kdState === 'focus') element.blur()
      }
      if (duplicates.length) throw new Error(`duplicate sample keys: ${duplicates.join(', ')}`)
      return result
    }, [...FINGERPRINT_PROPERTIES])

    expect(Object.keys(actual).length).toBeGreaterThan(200)
    // The focus sample must really record a ring, or the focus state would be a vacuous check
    expect(actual['UButton:state:focus']!['outline-style']).not.toBe('none')
    expect(actual['UButton:state:disabled']!['opacity']).not.toBe('1')

    if (testInfo.config.updateSnapshots === 'all' || testInfo.config.updateSnapshots === 'changed') {
      writeFingerprintDir(FINGERPRINT_DIR, actual)
      return
    }
    expect(existsSync(FINGERPRINT_DIR), 'no recorded fingerprint: run this spec with --update-snapshots and commit tests/e2e/snapshots/ui-catalog/').toBe(true)
    const expected = readFingerprintDir(FINGERPRINT_DIR)
    const problems = diffFingerprint(expected, actual)
    expect(problems.slice(0, 40), `${problems.length} differences (--update-snapshots records an intended change)`).toEqual([])
  })
})

test.describe('/ui board samples and the real board', () => {
  test('a visit to /ui leaves the stacks expanded on the board intact (#77: the samples keep their own stack state)', async ({ page, context }) => {
    const now = new Date().toISOString()
    const member = (id: string, title: string, topic: string): SeedTask => ({ id, title, status: 0, priority: 1, timeSpentSeconds: 0, timeBoxSeconds: null, topic, custom: {}, createdAt: now, updatedAt: now })
    await seedLocalBoard(context, [member('a1', 'Konzept ausarbeiten', 'Design'), member('a2', 'Farben abstimmen', 'Design'), member('a3', 'Raster festlegen', 'Design')], {}, { enabled: true, key: 'topic' })
    await page.goto('/tasks')
    const control = page.locator('#column-open-list .task-stack__control')
    const members = page.locator('#column-open-list [data-from-stack="Design"]')
    await control.click()
    await expect(members).toHaveCount(3)
    await expect(control).toHaveCount(0)

    // Client-side navigation: a reload would forget the (in-memory) expansion by itself
    const go = (path: string) => page.evaluate(p => (window as unknown as { useNuxtApp: () => { $router: { push: (to: string) => Promise<unknown> } } }).useNuxtApp().$router.push(p), path)
    await go('/ui?c=BoardColumn')
    await expectCatalogReady(page)
    await expect(page.locator('[data-kd-board-host]').first()).toBeAttached()
    await go('/tasks')
    await expect(members).toHaveCount(3)
    await expect(control).toHaveCount(0)
  })
})
