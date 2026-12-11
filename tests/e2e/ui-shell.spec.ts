import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

/**
 * The dev-only `/ui` catalog shell (#65): served by the E2E build (scripts/e2e-server.mjs sets KANDO_UI_CATALOG) and by
 * `nuxt dev`; a production build has no route (tests/config/ui-catalog-build-output.test.ts proves that one). The old
 * `/styleguide` is gone. Tokens are generated from the stylesheets and the app config, so the checks look for tokens
 * the code really defines. Chrome is English, light only.
 */

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

/** No serious or critical axe violation in the chrome (the samples and tile previews are the components' own business). */
async function expectNoBlockingAxe(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).exclude('[data-kd-sample]').exclude('[data-kd-preview]').analyze()
  const blocking = results.violations.filter(v => v.impact === 'serious' || v.impact === 'critical')
  expect(blocking.map(v => `${v.id}: ${v.nodes.slice(0, 3).map(n => `${n.target.join(' ')} (${[...n.any, ...n.all, ...n.none].flatMap(c => c.relatedNodes ?? []).slice(0, 2).map(r => r.html.slice(0, 120)).join(' ; ')})`).join(' | ')}`)).toEqual([])
}

/** CPU throttle that makes a dev machine as slow as CI's runner for the one-page view; on CI itself none (a throttle there would stack on the slow runner). Unverified on CI hardware: the first failure there prints the work to retune from.  (`.claude/rules/ui-catalog.md` "Time to ready"). */
const THROTTLE = process.env.CI ? 1 : 4
/**
 * The budget of the one-page view's own work until it is ready: script, layout and style recalculation of the main thread (CDP
 * `Performance.getMetrics`) at that throttle. The wall time is not held, since it doubles under load: five idle runs on the final page of
 * #1171 #1172 #1183 #1184 (2026-12-10) took 4.7-5.3 s, twelve beside five other workers 7.6-8.2 s (a full gate run 11.9 s). The work grows less:
 * idle 1838-2023 ms, loaded 2252-2445 ms, the gate's start-up burst 3787 ms (hence the best of up to four loads). 3200 ms is 1.3x the loaded worst; idle, the page may grow by 70 % before it fails here, and
 * the 10 s wait fails at about +110 %. A PR that fails it measured a real growth: profile it (ui-catalog.md), do not raise it.
 */
const READY_WORK_BUDGET_MS = 3200
/** Loads the budget test may take to get under it: a loaded machine passes on a quieter moment, a grown page on none. */
const READY_ATTEMPTS = 4

test.describe('/ui catalog shell', () => {
  // #1183: the one-page view's time to ready grew with every sample PR (6.1 s, 8.6 s, 10.3 s) and went red on `main` only once it crossed
  // the 10 s wait. This measures it at CI's speed and fails well under that wait, so the next growth shows in the PR that causes it.
  // At a 4x CPU throttle (CI's ~10 s at the time, .claude/rules/ui-catalog.md). It holds the page's own work, not the wall time (that
  // doubles on a loaded machine), and takes the best of a few loads: a gate run starts every worker at once, and growth shows in all of them.
  test('the one-page view is ready within its budget at CI-like speed (#1183)', async ({ page }) => {
    test.setTimeout(120_000)
    const runs: string[] = []
    let best = Number.POSITIVE_INFINITY
    for (let attempt = 1; attempt <= READY_ATTEMPTS && best >= READY_WORK_BUDGET_MS; attempt++) {
      const fresh = await page.context().newPage()
      const client = await fresh.context().newCDPSession(fresh)
      await client.send('Emulation.setCPUThrottlingRate', { rate: THROTTLE })
      await client.send('Performance.enable')
      await fresh.goto('/ui?v=all')
      // from the navigation's start to the flag, measured in the page: no round trip of the test runner in it
      const ms = Math.round(await fresh.evaluate(() => new Promise<number>((resolve) => {
        const ready = () => document.querySelector('[data-kd-catalog-ready]')
        if (ready()) return resolve(performance.now())
        const observer = new MutationObserver(() => {
          if (ready()) {
            observer.disconnect()
            resolve(performance.now())
          }
        })
        observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-kd-catalog-ready'] })
      })))
      const metrics = Object.fromEntries((await client.send('Performance.getMetrics')).metrics.map(metric => [metric.name, metric.value]))
      const workMs = Math.round((metrics.ScriptDuration! + metrics.LayoutDuration! + metrics.RecalcStyleDuration!) * 1000)
      runs.push(`${workMs} ms of work, ready after ${ms} ms`)
      best = Math.min(best, workMs)
      await fresh.close()
    }
    test.info().annotations.push({ type: 'catalog-ready-ms', description: `${runs.join('; ')} (budget ${READY_WORK_BUDGET_MS} ms, throttle ${THROTTLE}x)` })
    console.log(`catalog-ready-ms ${runs.join('; ')}`)
    expect(best, `script, layout and style work until [data-kd-catalog-ready] of /ui?v=all at ${THROTTLE}x CPU throttle, best of ${runs.length}: ${runs.join('; ')} (the wait is 10 s)`).toBeLessThan(READY_WORK_BUDGET_MS)
  })

  test('lists the Tokens part from the real sources, each token with its value and definition', async ({ page }) => {
    // the one-page view holds every token group at once
    await page.goto('/ui?v=all')
    await expect(page.locator('[data-kd-ui-catalog]')).toBeVisible()
    await expect(page.getByRole('heading', { level: 1, name: 'UI catalog' })).toHaveCount(1)
    await expect(page.getByRole('main')).toHaveCount(1)
    for (const name of ['Semantic colour roles', 'Palettes', 'Typography', 'Radii', 'Shadows', 'Spacing and sizes', 'Z-index', 'Motion', 'Breakpoints', 'Icon sizes', 'Component defaults from app.config']) {
      await expect(page.getByRole('heading', { level: 3, name, exact: true }), name).toBeVisible()
    }

    // A token the code defines: name, authored value, file and line, and the value under the mobile media query
    const gap = page.getByRole('listitem').filter({ has: page.locator('code', { hasText: /^--task-list-gap$/ }) })
    await expect(gap).toContainText('0.75rem')
    await expect(gap).toContainText(/assets\/css\/main\.css:\d+/)
    const noteHeight = page.getByRole('listitem').filter({ has: page.locator('code', { hasText: /^--task-note-height$/ }) })
    await expect(noteHeight).toContainText('max-width: 767px')

    // The frozen custom-forest ramp and the role mapping from app.config.ts
    await expect(page.getByText('primary → custom-forest')).toBeVisible()
    await expect(page.getByText('frozen (DESIGN.md)').first()).toBeVisible()
    await expect(page.locator('code', { hasText: /^custom-forest$/ }).first()).toBeVisible()

    // A token nothing defines does not appear
    await expect(page.locator('code', { hasText: /^--z-modal$/ })).toHaveCount(0)

    // The layer, motion and type tokens of #70 appear with today's value and the file that defines them
    for (const [token, value] of [['--z-overlay', '2100'], ['--duration-fast', '150ms'], ['--text-title', '0.9375rem']] as const) {
      const row = page.getByRole('listitem').filter({ has: page.locator('code', { hasText: new RegExp(`^${token}$`) }) })
      await expect(row, token).toContainText(value)
      await expect(row, token).toContainText(/assets\/css\/main\.css:\d+/)
    }
  })

  test('the Tokens view lists the groups as cards; a group opens alone (kd#127)', async ({ page }) => {
    await page.goto('/ui?v=tokens')
    const groups = page.getByRole('list', { name: 'Token groups' })
    await expect(groups.getByRole('listitem')).toHaveCount(13)
    await expect(page.locator('code', { hasText: /^--duration-fast$/ })).toHaveCount(0)
    await groups.getByRole('link', { name: 'Motion', exact: true }).click()
    await expect(page).toHaveURL(/v=tokens\.motion/)
    await expect(page.getByRole('heading', { level: 3 })).toHaveText(['Motion'])
    await expect(page.locator('code', { hasText: /^--duration-fast$/ })).toBeVisible()
    await expect(page.locator('code', { hasText: /^--task-list-gap$/ })).toHaveCount(0)
  })

  test('the overview shows the kit and the feature parts as tiles; the sidebar opens a group from the keyboard (kd#127)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/ui')
    await expect(page.locator('[data-kd-catalog-ready]')).toBeAttached()
    await expect(page.getByRole('heading', { level: 2, name: 'Overview' })).toBeVisible()
    await expect(page.getByRole('heading', { level: 3, name: 'Kit', exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { level: 3, name: 'Feature parts', exact: true })).toBeVisible()
    await expect(page.locator('[data-kd-tile="UButton"]')).toBeVisible()
    await expect(page.locator('[data-kd-tile="NewCardFlow"]')).toBeAttached()
    // a tile repeats a sample as a picture: none of them is a fingerprinted sample
    await expect(page.locator('[data-kd-sample]')).toHaveCount(0)
    await expect(page.locator('[data-kd-tile="UButton"] [data-kd-preview]')).toHaveCount(1)
    // a white card with a white preview at full scale (#1151): a chip at 75 % was hard to read
    const preview = page.locator('[data-kd-tile="UButton"] .tile-preview > div')
    await expect(preview).toHaveCSS('transform', 'none')
    await expect(page.locator('[data-kd-tile="UButton"] .tile-preview')).toHaveCSS('background-color', 'rgb(255, 255, 255)')

    // #1150: the tree lists every group and every component; the overview opens the kit
    const nav = page.getByRole('complementary').getByRole('navigation', { name: 'Catalog' })
    await expect(nav.getByRole('link', { name: 'Overview' })).toHaveAttribute('aria-current', 'page')
    const group = nav.getByRole('button', { name: /^Action/ })
    await expect(group).toHaveAttribute('aria-expanded', 'false')
    await group.focus()
    await page.keyboard.press('Enter')
    await expect(group).toHaveAttribute('aria-expanded', 'true')
    const item = nav.getByRole('link', { name: 'UButton', exact: true })
    await item.focus()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/c=UButton/)
    await expect(page.getByRole('heading', { level: 2, name: 'UButton' })).toBeFocused()
    // the component is the page; its group and tier hold it (a disclosure button says so in its name)
    await expect(item).toHaveAttribute('aria-current', 'page')
    await expect(nav.locator('[aria-current="page"]')).toHaveCount(1)
    await expect(nav.getByRole('button', { name: /^Action ?, holds the current page/ })).toBeVisible()
    await expect(nav.getByRole('button', { name: /^Kit ?, holds the current page/ })).toBeVisible()
    // the group's own view is one step away
    await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Action' }).click()
    await expect(page).toHaveURL(/v=kit\.action/)
    await expect(page.getByRole('heading', { level: 2, name: 'Kit: Action' })).toBeFocused()
    await expect(page.locator('[data-kd-tile="UButton"]')).toBeVisible()
    await expect(page.locator('[data-kd-tile="UInput"]')).toHaveCount(0)
    await expect(nav.getByRole('button', { name: /^Action ?, holds the current page/ })).toHaveAttribute('aria-expanded', 'true')
  })

  test('the overview counts the rows with a live sample and marks the rest on the tile and in the sidebar, never by colour alone (#1155)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/ui')
    await expect(page.locator('[data-kd-catalog-ready]')).toBeAttached()
    const line = page.locator('[data-kd-coverage]')
    await expect(line).toHaveText(/^\d+ of \d+ with a live sample$/)
    const [covered, total] = (await line.innerText()).match(/\d+/g)!.map(Number) as [number, number]
    // every manifest row counts: a tile each, and the tiles without a live sample are the gap
    await expect(page.locator('[data-kd-tile]')).toHaveCount(total)
    await expect(page.locator('[data-kd-tile] [data-kd-no-sample-marker]')).toHaveCount(total - covered)
    expect(covered).toBeGreaterThan(100)
    expect(total - covered).toBeGreaterThan(0)

    // a row without a live sample: a neutral skeleton of its kind with the words, a marker, and the accessible name says so
    const board = page.locator('[data-kd-tile="Board"]')
    await expect(board.locator('[data-kd-skeleton]')).toBeAttached()
    await expect(board.locator('[data-kd-skeleton]')).toContainText('No live sample')
    await expect(board.locator('[data-kd-preview]')).toHaveCount(0)
    await expect(board.getByRole('link', { name: /^Board ?, no live sample$/ })).toBeAttached()
    await expect(board.locator('.tile-preview')).not.toHaveText(/^(primitive|component|compound|block)$/)
    // a row with a live sample has neither
    const button = page.locator('[data-kd-tile="UButton"]')
    await expect(button.locator('[data-kd-skeleton]')).toHaveCount(0)
    await expect(button.getByRole('link', { name: 'UButton', exact: true })).toBeAttached()

    // the sidebar names it too: the kept notes (Board and its neighbours) are marked, a component with a sample is not
    const nav = page.getByRole('complementary').getByRole('navigation', { name: 'Catalog' })
    await nav.getByRole('button', { name: /^Feature parts/ }).click()
    await nav.getByRole('button', { name: /^Board/ }).click()
    await expect(nav.getByRole('link', { name: /^ColumnDropZone ?, no live sample$/ })).toBeVisible()
    await expect(nav.getByRole('link', { name: 'BoardColumnHeader', exact: true })).toBeVisible()
    await expect(nav.locator('[data-kd-no-sample-marker]').first()).toBeVisible()
  })

  test('the coverage line links to the rows without a live sample: one view of just those tiles, linkable and back-able (#1172)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/ui')
    await expect(page.locator('[data-kd-catalog-ready]')).toBeAttached()
    const link = page.locator('[data-kd-gaps-link]')
    const gaps = Number((await link.innerText()).match(/\d+/)![0])
    // the count in the link is the number of tiles that carry the marker on the overview
    await expect(page.locator('[data-kd-tile] [data-kd-no-sample-marker]')).toHaveCount(gaps)
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(24)

    await link.click()
    await expect(page).toHaveURL(/v=gaps/)
    await expect(page.getByRole('heading', { level: 2, name: 'Without a live sample' })).toBeFocused()
    await expect(page.locator('[data-kd-tile]')).toHaveCount(gaps)
    await expect(page.locator('[data-kd-tile] [data-kd-no-sample-marker]')).toHaveCount(gaps)
    await expect(page.locator('[data-kd-tile="BoardPageDots"]')).toHaveCount(0)
    await expect(page.locator('[data-kd-tile="Board"]')).toBeVisible()
    await expect(page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Overview' })).toBeVisible()

    // back returns to the overview; the way back link does too; a reload of the address shows the same view
    await page.goBack()
    await expect(page.getByRole('heading', { level: 2, name: 'Overview' })).toBeVisible()
    await page.goto('/ui?v=gaps&vp=mobile')
    await expect(page.locator('[data-kd-tile]')).toHaveCount(gaps)
    await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Overview' }).click()
    await expect(page).toHaveURL(/vp=mobile/)
    await expect(page.getByRole('heading', { level: 2, name: 'Overview' })).toBeVisible()
  })

  test('an overlay tile shows the open overlay itself, pinned and cropped by the tile, never a word for it (#1154)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/ui?v=kit.overlay')
    await expect(page.locator('[data-kd-catalog-ready]')).toBeAttached()
    for (const name of ['TaskCardContextMenu', 'AppDialog', 'UPopover']) {
      const tile = page.locator(`[data-kd-tile="${name}"]`)
      const content = tile.locator('[data-kd-preview] [data-kd-stage-portal] [data-slot="content"]').first()
      await expect(content).toBeVisible()
      const [preview, box] = [(await tile.locator('.tile-preview').boundingBox())!, (await content.boundingBox())!]
      // at full scale from the top left of the picture; the tile crops the rest
      expect(Math.round(box.x - preview.x)).toBe(12)
      expect(Math.round(box.y - preview.y)).toBe(12)
      await expect(tile.locator('.tile-preview')).not.toContainText(/^overlay$/)
    }
    // an overlay that renders inline when mounted (the palette, the topic editor's panel) shows that panel, not an empty picture
    await page.goto('/ui')
    await expect(page.locator('[data-kd-catalog-ready]')).toBeAttached()
    for (const name of ['UCommandPalette', 'TopicEditorHost']) {
      const panel = page.locator(`[data-kd-tile="${name}"] [data-kd-preview] [data-kd-stage-inline]`).locator('> *').first()
      await panel.scrollIntoViewIfNeeded()
      await expect(panel).toBeVisible()
    }
    // the tiles are pictures: no stage on the overview opens a guard or a page lock
    expect(await page.evaluate(() => getComputedStyle(document.body).pointerEvents)).toBe('auto')
  })

  test('a component page opens its branch on load; the sidebar folds to a rail and stays folded on the next page (#1150)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/ui?c=StatsTile')
    await expect(page.locator('[data-kd-catalog-ready]')).toBeAttached()
    const sidebar = page.getByRole('complementary')
    const nav = sidebar.getByRole('navigation', { name: 'Catalog' })
    await expect(nav.getByRole('link', { name: 'StatsTile', exact: true })).toHaveAttribute('aria-current', 'page')
    await expect(nav.getByRole('button', { name: /^Statistics ?, holds the current page/ })).toHaveAttribute('aria-expanded', 'true')
    await expect(nav.getByRole('button', { name: /^Feature parts ?, holds the current page/ })).toHaveAttribute('aria-expanded', 'true')
    // English group titles, never a folder name
    await expect(nav.getByRole('button', { name: /^Now window/ })).toBeVisible()
    await expect(nav.getByRole('button', { name: /^Legal/ })).toBeVisible()

    // the fold control is the sidebar icon at the top, in the bar above the sidebar (#1187), not under the tree
    const bar = page.getByRole('banner')
    const fold = bar.getByRole('button', { name: 'Collapse sidebar' })
    await expect(fold).toHaveAttribute('aria-expanded', 'true')
    await expect(fold).toHaveAttribute('aria-controls', (await sidebar.getAttribute('id'))!)
    await expect(sidebar.getByRole('button', { name: /sidebar/ })).toHaveCount(0)
    await fold.click()
    const unfold = bar.getByRole('button', { name: 'Expand sidebar' })
    await expect(unfold).toHaveAttribute('aria-expanded', 'false')
    expect((await sidebar.boundingBox())!.width).toBeLessThanOrEqual(64)
    // the rail names each place: its icons are in the label's ink, never the dimmed tone that read as nothing (#1187)
    // and each icon-only link carries its name (the tooltip only shows it on hover)
    await expect(nav.getByRole('link', { name: 'Overview', exact: true })).toBeVisible()
    await expect(nav.getByLabel('Feature parts, holds the current page', { exact: true })).toBeVisible()
    const railIcon = nav.getByRole('link', { name: 'Overview', exact: true }).locator('[data-slot="linkLeadingIcon"]')
    const ink = await railIcon.evaluate(element => getComputedStyle(element).color)
    const muted = await page.evaluate(() => { const probe = document.createElement('span'); probe.className = 'text-muted'; document.body.append(probe); const color = getComputedStyle(probe).color; probe.remove(); return color })
    expect(ink).toBe(muted)
    await page.getByRole('navigation', { name: 'Neighbours' }).getByRole('link').first().click()
    await expect(page).not.toHaveURL(/c=StatsTile/)
    await expect(unfold).toBeVisible()
    await unfold.click()
    await expect(nav.getByRole('button', { name: /^Statistics/ })).toBeVisible()
  })

  test('the sidebar keeps the current row in view inside its own box, never by moving the window; groups list A to Z (#1194)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    // the last row of the largest group (Board, A to Z): far below the sidebar's fold without the scroll
    await page.goto('/ui?c=TaskDraftCard')
    await expect(page.locator('[data-kd-catalog-ready]')).toBeAttached()
    const nav = page.getByRole('complementary').getByRole('navigation', { name: 'Catalog' })
    const inView = (name: string) => nav.evaluate((box, label) => {
      const row = [...box.querySelectorAll('a')].find(link => link.textContent?.trim().startsWith(label))
      if (!row) return 'missing'
      const [r, b] = [row.getBoundingClientRect(), box.getBoundingClientRect()]
      return r.top >= b.top && r.bottom <= b.bottom ? 'in view' : `out of view (${Math.round(r.top)} in ${Math.round(b.top)}-${Math.round(b.bottom)})`
    }, name)
    await expect.poll(() => inView('TaskDraftCard')).toBe('in view')
    expect(await nav.evaluate(box => box.scrollTop)).toBeGreaterThan(0)
    expect(await page.evaluate(() => window.scrollY)).toBe(0)
    // only the branch of the page is open: its component rows are the Board group's, A to Z
    const names = (await nav.locator('a[href*="c="]').allTextContents()).map(name => name.replace(', no live sample', '').trim())
    expect(names.length).toBeGreaterThan(20)
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))

    // a step to a neighbour keeps the new row in view; a row already in view does not move the tree
    await page.getByRole('navigation', { name: 'Neighbours' }).getByRole('link').first().click()
    await expect(page).not.toHaveURL(/c=TaskDraftCard/)
    const current = (await nav.locator('[aria-current="page"]').textContent())!.trim()
    await expect.poll(() => inView(current)).toBe('in view')
    const before = await nav.evaluate(box => box.scrollTop)
    await nav.getByRole('link', { name: 'TaskDraftCard', exact: true }).click()
    await expect(page).toHaveURL(/c=TaskDraftCard/)
    await expect(nav.getByRole('link', { name: 'TaskDraftCard', exact: true })).toHaveAttribute('aria-current', 'page')
    expect(await nav.evaluate(box => box.scrollTop)).toBe(before)
    expect(await page.evaluate(() => window.scrollY)).toBe(0)

    // the phone drawer opens with the current row in view
    await page.setViewportSize({ width: 390, height: 844 })
    await page.getByRole('button', { name: 'Open navigation' }).click()
    const row = page.getByRole('dialog', { name: 'UI catalog' }).getByRole('link', { name: 'TaskDraftCard', exact: true })
    await expect(row).toHaveAttribute('aria-current', 'page')
    await expect(row).toBeInViewport()
  })

  test('a tile opens the page of its component; the breadcrumb and the back button lead back (kd#127)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/ui?v=kit.action')
    await page.locator('[data-kd-tile="UButton"]').getByRole('link', { name: 'UButton' }).click()
    await expect(page).toHaveURL(/c=UButton/)
    await expect(page.getByRole('heading', { level: 2, name: 'UButton' })).toBeFocused()
    await expect(page.locator('#component-UButton')).toContainText('The one button of the app')
    await expect(page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Action' })).toBeVisible()
    await page.goBack()
    await expect(page).toHaveURL(/v=kit\.action/)
    await expect(page.locator('[data-kd-tile="UButton"]')).toBeVisible()
  })

  test('quick results at the field never change the page; arrows and Enter open a hit, Esc closes, `/` focuses (#1153)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/ui?c=UButton')
    await expect(page.locator('[data-kd-catalog-ready]')).toBeAttached()
    const search = page.getByRole('combobox', { name: 'Search components and tokens' })
    const panel = page.getByRole('listbox', { name: 'Search results' })
    await page.locator('body').press('/')
    await expect(search).toBeFocused()
    await page.keyboard.type('stats ring')
    await expect(panel).toBeVisible()
    await expect(search).toHaveAttribute('aria-expanded', 'true')
    // both tiers: StatsRing is kit, StatsEstimateRing a statistics part; the page under the panel stays
    await expect(panel.getByRole('group', { name: 'Kit' }).getByRole('option', { name: /StatsRing/ })).toBeVisible()
    await expect(panel.getByRole('group', { name: 'Feature parts' }).getByRole('option', { name: /StatsEstimateRing/ })).toBeVisible()
    await expect(page).toHaveURL(/c=UButton/)
    await expect(page.locator('#component-UButton')).toBeVisible()
    await expectNoBlockingAxe(page)

    // the focus leaving the search by Tab closes the panel; back in the field it opens again
    await page.keyboard.press('Tab')
    await expect(search).not.toBeFocused()
    await expect(panel).toBeHidden()
    await expect(search).toHaveAttribute('aria-expanded', 'false')
    await search.focus()
    await expect(panel).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(panel).toBeHidden()
    await expect(search).toHaveAttribute('aria-expanded', 'false')
    await page.keyboard.press('ArrowDown')
    await expect(panel).toBeVisible()
    // ArrowDown moved past the first hit: the second is the highlighted option, Enter opens it
    const second = panel.getByRole('option').nth(1)
    await expect(second).toHaveAttribute('aria-selected', 'true')
    await expect(search).toHaveAttribute('aria-activedescendant', (await second.getAttribute('id'))!)
    const picked = (await second.locator('span').first().textContent())!.trim()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(new RegExp(`c=${picked}(&|$)`))
    await expect(panel).toBeHidden()

    // nothing matched says so in a status line, never in an empty listbox; a click outside closes it
    await search.fill('zzzz')
    const none = page.getByRole('status').filter({ hasText: 'Nothing matches “zzzz”.' })
    await expect(none).toBeVisible()
    await expect(panel).toBeHidden()
    await expect(search).toHaveAttribute('aria-expanded', 'false')
    await expectNoBlockingAxe(page)
    await page.mouse.click(1200, 600)
    await expect(none).toBeHidden()
  })

  test('"Show all" opens the results page: its own address, the only marked place, reload and Back work; a token name finds its group (#1153)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/ui?c=UButton')
    await expect(page.locator('[data-kd-catalog-ready]')).toBeAttached()
    const search = page.getByRole('combobox', { name: 'Search components and tokens' })
    await search.fill('menu')
    const showAll = page.getByRole('option', { name: /^Show all \d+ results for “menu”/ })
    await showAll.click()
    await expect(page).toHaveURL(/q=menu/)
    await expect(page.getByRole('heading', { level: 2, name: 'Results: menu' })).toBeFocused()
    await expect(page.locator('[data-kd-tile="UDropdownMenu"]')).toBeVisible()
    await expect(search).toHaveValue('menu')
    const nav = page.getByRole('complementary').getByRole('navigation', { name: 'Catalog' })
    await expect(nav.locator('[aria-current]')).toHaveCount(1)
    await expect(nav.getByRole('link', { name: 'Results: menu' })).toHaveAttribute('aria-current', 'page')

    await page.reload()
    await expect(page.locator('[data-kd-catalog-ready]')).toBeAttached()
    await expect(page.getByRole('heading', { level: 2, name: 'Results: menu' })).toBeVisible()
    await page.goBack()
    await expect(page).toHaveURL(/c=UButton/)
    await expect(page.locator('#component-UButton')).toBeVisible()

    // the page has the quick panel's groups, best first; no category headings (#1192)
    await page.goto('/ui?q=menu')
    await expect(page.locator('[data-kd-catalog-ready]')).toBeAttached()
    await expect(page.getByRole('main').getByRole('heading', { level: 3 }).first()).toHaveText(/^Kit/)

    // a task phrase finds components by their texts; the page lists them in the order of the panel
    await search.fill('confirm a destructive action')
    const panel = page.getByRole('listbox', { name: 'Search results' })
    const kitHits = panel.getByRole('group', { name: 'Kit' }).getByRole('option')
    await expect(kitHits.first()).toBeVisible()
    const quickOrder = (await kitHits.locator('span:first-child').allTextContents()).map(name => name.trim())
    expect(quickOrder.length).toBeGreaterThan(0)
    await page.goto('/ui?q=confirm a destructive action')
    await expect(page.locator('[data-kd-catalog-ready]')).toBeAttached()
    const kitSection = page.getByRole('region', { name: /^Kit/ })
    await expect(kitSection.locator('[data-kd-tile]').first()).toBeVisible()
    const pageOrder = await kitSection.locator('[data-kd-tile]').evaluateAll(tiles => tiles.map(tile => tile.getAttribute('data-kd-tile')))
    expect(pageOrder.slice(0, quickOrder.length)).toEqual(quickOrder)

    // "button" leads with UButton
    await page.goto('/ui?q=button')
    await expect(page.locator('[data-kd-catalog-ready]')).toBeAttached()
    await expect(page.getByRole('region', { name: /^Kit/ }).locator('[data-kd-tile]').first()).toHaveAttribute('data-kd-tile', 'UButton')

    // a token name finds the section that lists it
    await search.fill('--ui-bg-muted')
    await expect(page.getByRole('listbox', { name: 'Search results' }).getByRole('group', { name: 'Tokens' }).getByRole('option', { name: /Surfaces and colour tokens/ })).toBeVisible()
    await page.goto('/ui?q=zzzz')
    await expect(page.getByRole('main').getByText('Nothing matches “zzzz”.')).toBeVisible()
  })

  test('on a phone the tree opens in a drawer from the menu button, closes after a choice and hands the focus back (#1150)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/ui')
    await expect(page.locator('[data-kd-catalog-ready]')).toBeAttached()
    await expect(page.getByRole('complementary')).toBeHidden()
    // the search placeholder fits the phone field (#1153 known issue: it was cut)
    const search = page.getByRole('combobox', { name: 'Search components and tokens' })
    expect(await search.evaluate((el: HTMLInputElement) => {
      const probe = document.createElement('span')
      probe.style.font = getComputedStyle(el).font
      probe.textContent = el.placeholder
      document.body.append(probe)
      const fits = probe.getBoundingClientRect().width <= el.clientWidth
      probe.remove()
      return fits
    })).toBe(true)
    const menu = page.getByRole('button', { name: 'Open navigation' })
    await menu.click()
    const drawer = page.getByRole('dialog', { name: 'UI catalog' })
    const tree = drawer.getByRole('navigation', { name: 'Catalog' })
    // a branch slides open (200 ms): a click during the slide presses one row and releases over another
    // only the tree's own finite animations: the page also runs endless ones (spinner samples)
    const settled = () => tree.evaluate(element => Promise.all(element.getAnimations({ subtree: true })
      .filter(animation => animation.effect?.getTiming().iterations !== Infinity)
      .map(animation => animation.finished.catch(() => undefined))))
    await tree.getByRole('button', { name: /^Feature parts/ }).click()
    await settled()
    await tree.getByRole('button', { name: /^Statistics/ }).click()
    await settled()
    await tree.getByRole('link', { name: 'StatsTile', exact: true }).click()
    await expect(page).toHaveURL(/c=StatsTile/)
    await expect(drawer).toBeHidden()
    await expect(menu).toBeFocused()
    // opened again, the branch of the page is open and the page is marked
    await menu.click()
    await expect(tree.getByRole('link', { name: 'StatsTile', exact: true })).toHaveAttribute('aria-current', 'page')
    await tree.getByRole('link', { name: 'Overview' }).click()
    await expect(drawer).toBeHidden()
    await expect(page.locator('[data-kd-tile="StatsTile"]')).toBeVisible()
  })

  test('has no app bar (a tool page, not an app destination)', async ({ page }) => {
    await page.goto('/ui')
    await expect(page.locator('[data-kd-ui-catalog]')).toBeVisible()
    await expect(page.getByRole('link', { name: 'UI catalog' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Mehr', exact: true })).toHaveCount(0)
  })

  for (const [label, viewport] of [['desktop', { width: 1280, height: 800 }], ['mobile 390', { width: 390, height: 844 }]] as const) {
    for (const [view, url] of [['overview', '/ui'], ['tokens', '/ui?v=tokens.roles'], ['a component', '/ui?c=UButton'], ['a menu on a stage', '/ui?c=TaskCardContextMenu'], ['dialogs on a stage', '/ui?c=AppDialog']] as const) {
      test(`${label}, ${view}: no serious or critical axe violation and no horizontal scroll`, async ({ page }) => {
        await page.setViewportSize(viewport)
        await page.goto(url)
        await expect(page.locator('[data-kd-catalog-ready]')).toBeAttached()
        // resolved colours are read after mount: wait for the first role ramp to paint
        if (view === 'tokens') await expect(page.locator('#tokens-roles ~ div ul li ul li').first()).toBeVisible()
        // The samples and tile previews are the app's own components (judged by a11y.spec.ts); the chrome of the page is held to AA
        await expectNoBlockingAxe(page)
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
        expect(overflow).toBeLessThanOrEqual(0)
      })
    }
  }

  for (const [view, url] of [['overview', '/ui'], ['tokens', '/ui?v=tokens'], ['a component', '/ui?c=StatsTrendBars'], ['one page', '/ui?v=all'], ['a menu on a stage', '/ui?c=TaskCardContextMenu'], ['dialogs on a stage', '/ui?c=AppDialog']] as const) {
    test(`${view}: every link of the chrome is at least 24 px high and wide (target size, whatever sits next to it)`, async ({ page }) => {
      // axe's target-size passes a smaller link when nothing is near it, which made the rule depend on layout timing and font rendering
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto(url)
      await expect(page.locator('[data-kd-catalog-ready]')).toBeAttached()
      const small = await page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('[data-kd-ui-catalog] a'))
        .filter(link => !link.closest('[data-kd-sample], [data-kd-preview]'))
        .map(link => ({ link, box: link.getBoundingClientRect() }))
        .filter(({ box }) => box.width > 0 && (box.height < 24 || box.width < 24))
        .map(({ link, box }) => `${link.getAttribute('href')} ${Math.round(box.width)}x${Math.round(box.height)}`))
      expect(small).toEqual([])
    })

    test(`${view}: the page stays where it was loaded and the sticky header covers no link of the chrome (kd#152)`, async ({ page }) => {
      // A sample that brings itself into view on mount (TaskDraftCard, the add slot's draft) slid the overview ~2860 px down;
      // the header then lay over the link that stood there, and axe's target-size saw it or not depending on when it ran
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto(url)
      await expect(page.locator('[data-kd-catalog-ready]')).toBeAttached()
      // 60 frames: a smooth scroll that a sample starts on mount shows within the first few
      const farthest = await page.evaluate(() => new Promise<number>((resolve) => {
        let max = window.scrollY
        let frames = 0
        const tick = () => {
          max = Math.max(max, window.scrollY)
          frames += 1
          if (frames < 60) requestAnimationFrame(tick)
          else resolve(max)
        }
        requestAnimationFrame(tick)
      }))
      expect(farthest, 'a sample scrolled the page').toBe(0)
      // Platform-independent form of axe's "obscured" (target-size): what is hit at the centre of every visible chrome link is that link
      const covered = await page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('[data-kd-ui-catalog] a'))
        .filter(link => !link.closest('[data-kd-sample], [data-kd-preview]'))
        .flatMap((link) => {
          const box = link.getBoundingClientRect()
          const x = box.x + box.width / 2
          const y = box.y + box.height / 2
          if (box.width === 0 || x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) return []
          // a link scrolled out of its own scroll box (the sidebar tree) is clipped, not covered
          for (let box2 = link.parentElement; box2; box2 = box2.parentElement) {
            const style = getComputedStyle(box2)
            if (!/(auto|scroll|hidden)/.test(style.overflowY)) continue
            const clip = box2.getBoundingClientRect()
            if (y < clip.top || y >= clip.bottom || x < clip.left || x >= clip.right) return []
          }
          const hit = document.elementFromPoint(x, y)
          if (!hit || link.contains(hit) || hit.contains(link)) return []
          return [`${link.getAttribute('href')} at ${Math.round(x)},${Math.round(y)} is under <${hit.tagName.toLowerCase()} ${hit.getAttribute('placeholder') ?? hit.textContent?.trim().slice(0, 30) ?? ''}>`]
        }))
      expect(covered).toEqual([])
    })
  }

  test('/styleguide is gone: no old page renders', async ({ page }) => {
    await page.goto('/styleguide')
    await expect(page.locator('[data-kd-ui-catalog]')).toHaveCount(0)
    await expect(page.getByText('Stil-Leitfaden')).toHaveCount(0)
  })
})
