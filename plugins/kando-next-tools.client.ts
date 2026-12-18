/**
 * @module kando-next-tools
 * @description Kan-do Next's test tools (#1036): the command-palette group "Szenario laden" and, in the Kan-do Next
 * desktop build, the in-memory token of a running Notion stub scenario. The group exists only where
 * `scenarioToolsEnabled` says (the Next build, and `nuxt dev` in a browser); every other build drops this plugin's body
 * at build time (`__KANDO_NEXT__ || import.meta.dev` is a literal there).
 * @responsibility
 * - Start (Next desktop, after the Keychain bootstrap): a running stub puts its token into the in-memory Notion config,
 *   never into persisted state or the Keychain; a real token set later (the settings page) ends the stub
 * - Palette: one row per scenario; its one child row confirms that loading replaces the app's data, then loads it
 *   (Next: the data file, `lib/kandoNext.ts`; `nuxt dev`: the `?seed=` URL)
 */
import { watch } from 'vue'
import { closeCommandPalette } from '~/composables/useCommandPalette'
import { useErrorHandler } from '~/composables/useErrorHandler'
import { LocalizedError } from '~/lib/errorMessages'
import { translate } from '~/lib/i18n'
import { loadScenario } from '~/lib/kandoNext'
import { activeStubToken, endNotionStub } from '~/lib/kandoNextNotionStub'
import { NEXT_SCENARIOS, scenarioSeedQuery, scenarioToolsEnabled, type NextScenario } from '~/lib/nextScenarios'
import { isStubToken } from '~/lib/notionStubCore'
import { isOverlayWindow } from '~/lib/overlayWindow'
import { registerPaletteExtension } from '~/lib/paletteExtensions'
import { withoutPersistence } from '~/lib/dataStorage'
import { useNotionConfigStore } from '~/store/notionConfig'
import { useNextNotes } from '~/composables/useNextNotes'
import { isTauri } from '~/utils/isTauri'

export default defineNuxtPlugin({
  name: 'kando-next-tools',
  dependsOn: ['secrets'],
  async setup(nuxtApp) {
    if (__KANDO_NEXT__ || import.meta.dev) {
      if (isOverlayWindow()) return
      if (!scenarioToolsEnabled({ kandoNext: __KANDO_NEXT__, dev: import.meta.dev, tauri: isTauri() })) return

      if (__KANDO_NEXT__ && isTauri()) await applyStubToken()

      const appVersion = String(useRuntimeConfig().public.clientVersion ?? '')
      const load = (scenario: NextScenario) => {
        closeCommandPalette()
        if (!__KANDO_NEXT__) {
          window.location.assign(`/tasks?${scenarioSeedQuery(scenario)}`)
          return
        }
        void loadScenario(scenario, appVersion).then((result) => {
          if (result !== 'blocked' && result !== 'failed') return
          nuxtApp.runWithContext(() => useErrorHandler().handleError(new LocalizedError(result === 'blocked' ? 'kandoNext.scenarioBlocked' : 'kandoNext.scenarioFailed')))
        })
      }

      // "Neu in diesem Build" (#1037): the Kan-do Next build only, once per start after mount, never during onboarding
      if (__KANDO_NEXT__ && isTauri()) {
        nuxtApp.hook('app:mounted', () => {
          void nuxtApp.vueApp.runWithContext(() => {
            const router = useRouter()
            return useNextNotes(__KANDO_NEXT_BUILD__).checkOnStart(() => router.currentRoute.value.path.startsWith('/welcome'))
          })
        })
      }

      registerPaletteExtension(() => [
        ...(__KANDO_NEXT__
          ? [{
              id: 'kando-next-notes',
              label: translate('kandoNext.group'),
              items: [{
                id: 'kando-next-notes-open',
                label: translate('kandoNext.notes.open'),
                icon: 'i-lucide-sparkle',
                onSelect: () => {
                  closeCommandPalette()
                  // No modal on modal: the dialog opens once the palette has left the DOM
                  afterDialogsLeave(() => useNextNotes(__KANDO_NEXT_BUILD__).openNotes())
                },
              }],
            }]
          : []),
        {
        id: 'kando-next-scenarios',
        label: translate('kandoNext.scenarios.group'),
        items: NEXT_SCENARIOS.map(scenario => ({
          id: `kando-next-scenario-${scenario.id}`,
          label: translate(`kandoNext.scenarios.${scenario.id}.label`),
          description: translate(`kandoNext.scenarios.${scenario.id}.description`),
          icon: scenario.icon,
          // Ask in place: the confirm is the one row inside the scenario (Backspace or the back arrow return)
          children: [{
            id: `kando-next-scenario-${scenario.id}-load`,
            label: translate('kandoNext.scenarios.confirm'),
            description: translate('kandoNext.scenarios.confirmDescription'),
            icon: 'i-lucide-rotate-ccw',
            onSelect: () => load(scenario),
          }],
        })),
      }])
    }
  },
})

/**
 * A running Notion stub scenario: its token into the in-memory config (over a Keychain token the bootstrap applied),
 * outside persistence. A non-stub token set later ends the stub, so the next start keeps that token.
 */
async function applyStubToken(): Promise<void> {
  const token = activeStubToken()
  if (!token) return
  const notionConfig = useNotionConfigStore()
  if (!notionConfig.config) {
    endNotionStub()
    return
  }
  await withoutPersistence(() => {
    notionConfig.config = { ...notionConfig.config!, token }
  })
  const stop = watch(() => notionConfig.config?.token, (next) => {
    if (isStubToken(next)) return
    endNotionStub()
    stop()
  })
}

/** Runs `then` once no dialog is in the DOM any more (the palette's leave transition), at the latest after about a second. */
function afterDialogsLeave(then: () => void, framesLeft = 60): void {
  if (framesLeft <= 0 || !document.querySelector('[role="dialog"]')) {
    then()
    return
  }
  requestAnimationFrame(() => afterDialogsLeave(then, framesLeft - 1))
}
