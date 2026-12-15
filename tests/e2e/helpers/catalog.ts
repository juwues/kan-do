/**
 * @module catalog
 * @description Shared E2E helper to wait until the dev-only `/ui` catalog has loaded every entry.
 */

import { expect, type Page } from '@playwright/test'

/**
 * How long a spec waits for `[data-kd-catalog-ready]` on the one-page view (`?v=all`, #1293). It mounts every sample at once and
 * takes 6.9-7.7 s to get ready on a CI runner in a normal window, 10.5 s on the one that failed `main` run 49555168445, with the
 * same page size every time (26.7k elements, 62 open stages, 10.9k listeners). The default 10 s `expect` timeout left it 30 %.
 * The page's size is guarded by the budget of `ui-shell.spec.ts` (#1208), so this wait only has to cover the machine's speed.
 * A test that loads `?v=all` also needs `test.slow()`: the 30 s test timeout would end it before this wait does.
 */
export const ONE_PAGE_READY_TIMEOUT = 30_000

/**
 * Waits until `pages/ui.vue` has set `data-kd-catalog-ready` (every entry resolved, its samples mounted). Only the one-page view gets
 * the long wait; every other `/ui` page is small and keeps the default `expect` timeout, so a broken flag there still fails fast with the locator's message.
 */
export async function expectCatalogReady(page: Page): Promise<void> {
  const onePage = new URL(page.url()).searchParams.get('v') === 'all'
  await expect(page.locator('[data-kd-catalog-ready]')).toBeAttached(onePage ? { timeout: ONE_PAGE_READY_TIMEOUT } : undefined)
}
