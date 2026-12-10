// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createSSRApp, defineComponent, h, ref, type Component } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { useAppNav, useLiveRoute, type LiveRoute } from '~/composables/useAppNav'
import { recapOpen } from '~/composables/useNewDayRecap'
import { createLiveRouteFixture, provideAppNavFixture } from '~/dev-tools/ui-catalog/appNavFixture'

const router = ref({ path: '/trash', fullPath: '/trash', meta: {} })
vi.mock('nuxt/app', () => ({ useRouter: () => ({ currentRoute: router }), navigateTo: vi.fn() }))

/** Renders a reader below a component whose setup runs `provider` (a catalog fixture's place). */
async function readBelow(provider: () => void) {
  const seen: { route: LiveRoute | null, nav: ReturnType<typeof useAppNav> | null } = { route: null, nav: null }
  const Reader = defineComponent({ setup() { seen.route = useLiveRoute(); seen.nav = useAppNav(); return () => h('i') } })
  const Provider = defineComponent({ setup() { provider(); return () => h(Reader as Component) } })
  await renderToString(createSSRApp(Provider))
  return seen
}

describe('useLiveRoute and useAppNav overrides (#1165, the /ui module-state seam)', () => {
  it('the app path: outside a component and in one without a provider it is the router\'s live route', async () => {
    expect(useLiveRoute()).toBe(router)
    const seen = await readBelow(() => {})
    expect(seen.route).toBe(router)
    expect(seen.nav?.currentPlace.value).toBe('more')
    expect(seen.nav?.recapShown.value).toBe(false)
  })

  it.each([
    ['/tasks', 'board', null],
    ['/statistics', 'statistics', null],
    ['/settings', 'more', 'nav.settings'],
    ['/trash', 'more', 'nav.trash'],
  ])('below a fixture route %s the bar selects %s, whatever the router holds', async (path, place, third) => {
    const seen = await readBelow(() => provideAppNavFixture({ path }))
    expect(seen.route?.value.path).toBe(path)
    expect(seen.nav?.showsBar.value).toBe(true)
    expect(seen.nav?.currentPlace.value).toBe(place)
    expect(seen.nav?.thirdItem.value?.labelKey ?? null).toBe(third)
    expect(router.value.path).toBe('/trash')
  })

  it('the recap fixture opens the recap for the bar alone: Rückblick on the board, the module state stays closed', async () => {
    const seen = await readBelow(() => provideAppNavFixture({ path: '/tasks', recap: true }))
    expect(seen.nav?.recapShown.value).toBe(true)
    expect(seen.nav?.selectedPlace.value).toBe('recap')
    expect(recapOpen.value).toBe(false)
  })

  it('a fixture route has no `appNav: false`: the bar shows even though /ui\'s own route opts out', () => {
    expect(createLiveRouteFixture('/tasks').value.meta).toEqual({})
  })
})
