import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, h, type Component } from 'vue'
import { NotionClientAPI } from '~/integrations/NotionClientAPI'
import { useNotionSetupApi, type NotionSetupApiFactory } from '~/composables/useNotionSetupApi'
import WizardController from '~/components/notion/setup/wizard/WizardController.vue'
import { createNotionSetupApi, fixtureNotionConfig, provideNotionSetupFixture, FIXTURE_DATABASES, FIXTURE_NOTION_TOKEN } from '~/dev-tools/ui-catalog/notionSetupFixture'
import { demoNotionSchema } from '~/dev-tools/ui-catalog/fixtureData'
import { useNotionConfigStore } from '~/store/notionConfig'
import { useIntegrationHealthStore } from '~/store/integrationHealth'

// The wizard writes through `useSecrets` (the Keychain) on its last step only: a fixture sample never gets there.
const secretsMock = { available: true, set: vi.fn(async () => {}), remove: vi.fn(async () => {}), status: vi.fn() }
vi.mock('~/composables/useSecrets', async (importOriginal) => ({ ...(await importOriginal<typeof import('~/composables/useSecrets')>()), useSecrets: () => secretsMock }))
vi.mock('~/utils/featureFlags', () => ({ useFeatureFlags: () => ({ notionDataSourceSelection: false }) }))
vi.mock('~/composables/useErrorHandler', () => ({ useErrorHandler: () => ({ handleError: vi.fn() }) }))

const stubs = { TokenStep: true, DatabaseSelectionStep: true, MappingStep: true, CustomPropertiesStep: true, PriorityMappingStep: true, StatusMappingStep: true }
const mountOptions = { directives: { 'auto-animate': {} } }

function mountBelow(provider: () => void, child: Component) {
  return mount(defineComponent({
    setup() {
      provider()
      return () => h(child)
    },
  }), { global: mountOptions })
}

describe('useNotionSetupApi override (#1163, the /ui seam of the Notion setup)', () => {
  let fetchSpy: MockInstance<typeof fetch>
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    // Every call of the browser client goes through `fetch` to the proxy routes (`/api/notion/...`); a response keeps the app path from throwing
    // A fresh response per call: a shared one has its body used up by the second call, which the client retries after a backoff, into a later test's spy
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ results: [] }), { status: 200, headers: { 'content-type': 'application/json' } }))
  })
  afterEach(() => fetchSpy.mockRestore())

  it('gives the real client outside a component and in a component without a provider', () => {
    expect(useNotionSetupApi()('ntn_x')).toBeInstanceOf(NotionClientAPI)
    let factory: NotionSetupApiFactory | null = null
    const Reader = defineComponent({ setup() { factory = useNotionSetupApi(); return () => h('i') } })
    mountBelow(() => {}, Reader).unmount()
    expect(factory!('ntn_x')).toBeInstanceOf(NotionClientAPI)
  })

  it('the fixture client lists one database and answers every schema read with the demo schema, without a request', async () => {
    const api = createNotionSetupApi()
    expect((await api.searchDatabases()).results).toEqual(FIXTURE_DATABASES)
    expect((await api.searchDataSources()).results).toEqual([])
    expect((await api.getDatabase('any')).properties).toEqual(demoNotionSchema())
    expect((await api.getDataSource('any')).properties).toEqual(demoNotionSchema())
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('control: the wizard of the app, with a token, asks Notion\'s proxy routes for the databases on mount', async () => {
    const wrapper = mount(WizardController, { props: { token: FIXTURE_NOTION_TOKEN, mode: 'setup' }, global: { ...mountOptions, stubs } })
    await flushPromises()
    expect(fetchSpy.mock.calls.some(([url]) => String(url).includes('/api/notion'))).toBe(true)
    wrapper.unmount()
  })

  // The four WizardController examples of the entry, and the two NotionSetupFlow props it takes from the stores
  const examples: Array<{ name: string, props: Record<string, unknown>, fixture: Parameters<typeof provideNotionSetupFixture>[0], step: string }> = [
    { name: 'token', props: {}, fixture: {}, step: 'token' },
    { name: 'token, broken', props: { broken: true }, fixture: { broken: true }, step: 'token' },
    { name: 'database', props: { token: FIXTURE_NOTION_TOKEN }, fixture: {}, step: 'database' },
    { name: 'mapping (settings, stored connection)', props: { mode: 'settings' }, fixture: { configured: true }, step: 'mapping' },
  ]
  it.each(examples)('the wizard example "$name" sits on its step and no request reaches Notion nor the Keychain', async ({ props, fixture, step }) => {
    const wrapper = mountBelow(() => provideNotionSetupFixture(fixture), defineComponent({
      setup: () => () => h(WizardController, { ...props, animate: false }),
    }))
    await flushPromises()
    await flushPromises()

    expect((wrapper.findComponent(WizardController).vm as unknown as { step: string }).step).toBe(step)
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(secretsMock.set).not.toHaveBeenCalled()
    expect(secretsMock.remove).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('the database step lists the fixture\'s database and the settings run reads its schema from the fixture client', async () => {
    const wrapper = mountBelow(() => provideNotionSetupFixture({ configured: true }), defineComponent({
      setup: () => () => h(WizardController, { mode: 'settings', animate: false }),
    }))
    await flushPromises()
    await flushPromises()
    const vm = wrapper.findComponent(WizardController).vm as unknown as { databases: unknown[], selectedDatabase: string }
    expect(vm.databases).toEqual(FIXTURE_DATABASES)
    expect(vm.selectedDatabase).toBe(fixtureNotionConfig().databaseId)
    expect(fetchSpy).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('seeds the stores it is given and nothing else: the broken state and the stored connection', () => {
    const health = useIntegrationHealthStore()
    const config = useNotionConfigStore()
    expect(health.isBroken('notion')).toBe(false)
    expect(config.config).toBeNull()
    mountBelow(() => provideNotionSetupFixture({ broken: true, configured: true }), defineComponent({ setup: () => () => h('i') })).unmount()
    expect(health.isBroken('notion')).toBe(true)
    expect(config.config?.token).toBe(FIXTURE_NOTION_TOKEN)
    // a stored connection without an archive status or data source: saving it starts no statistics backfill
    expect(config.config?.statusMapping.archive).toBeUndefined()
    expect(config.config?.dataSourceId).toBeNull()
  })
})
