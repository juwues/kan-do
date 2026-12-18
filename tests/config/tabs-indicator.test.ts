// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { tv } from 'tailwind-variants'
import nuxtUiTabs from '../../.nuxt/ui/tabs'

// #1341: the active tab of a horizontal `link` strip has a 2 px underline (`h-0.5`) at every size, not only at `xl`
// (the settings page navigation, 2 px already); a pill strip keeps its own indicator. This merges the theme the way
// `UTabs` does (`tv({ extend: theme, ...appConfig.ui.tabs })`) and reads the indicator slot per size.

const SIZES = ['xs', 'sm', 'md', 'lg', 'xl'] as const

describe('tabs: active link underline is 2 px at every size (#1341)', () => {
  let tabs: ReturnType<typeof tv>

  beforeEach(async () => {
    vi.resetModules()
    vi.stubGlobal('defineAppConfig', (config: unknown) => config)
    const { default: config } = await import('~/app.config')
    const appTabs = (config as unknown as { ui: { tabs: Record<string, unknown> } }).ui.tabs
    tabs = tv({ extend: tv(nuxtUiTabs as never), ...appTabs } as never)
  })
  afterEach(() => { vi.unstubAllGlobals() })

  const indicator = (props: Record<string, string>): string[] =>
    ((tabs(props) as unknown as { indicator: () => string }).indicator()).split(/\s+/)

  it.each(SIZES)('link, horizontal, %s: h-0.5 and no 1 px height', (size) => {
    const classes = indicator({ variant: 'link', orientation: 'horizontal', size, color: 'primary' })
    expect(classes).toContain('h-0.5')
    expect(classes).not.toContain('h-px')
  })

  it.each(SIZES)('pill, horizontal, %s: no 2 px underline', (size) => {
    expect(indicator({ variant: 'pill', orientation: 'horizontal', size, color: 'primary' })).not.toContain('h-0.5')
  })
})
