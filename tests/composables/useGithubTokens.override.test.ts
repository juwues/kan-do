import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, type Component } from 'vue'
import { toastAddMock } from '../mocks/nuxt-imports'

// Counts every route to the Keychain and to GitHub: a fixture action must reach none.
const secretsMock = {
  available: true,
  status: vi.fn(async () => ({ 'github-updates': { state: 'ok', present: false, last4: null, rejected: false, source: 'keychain' }, 'github-feedback': { state: 'ok', present: false, last4: null, rejected: false, source: 'keychain' } })),
  set: vi.fn(async () => {}),
  remove: vi.fn(async () => {}),
  githubRequest: vi.fn(async () => ({ status: 200, body: {} })),
  get: vi.fn(),
}
vi.mock('~/composables/useSecrets', async (importOriginal) => ({
  ...(await importOriginal<typeof import('~/composables/useSecrets')>()),
  useSecrets: () => secretsMock,
}))
vi.mock('~/composables/useErrorHandler', () => ({ useErrorHandler: () => ({ handleError: vi.fn() }) }))

const { resetGithubTokensState, showRow, useGithubTokens } = await import('~/composables/useGithubTokens')
const { createGithubTokensFixture, provideGithubTokensFixture } = await import('~/dev-tools/ui-catalog/githubTokensFixture')

type Tokens = ReturnType<typeof useGithubTokens>

function mountBelow(provider: () => void, child: Component) {
  return mount(defineComponent({
    setup() {
      provider()
      return () => h(child)
    },
  }))
}

function captureTokens() {
  const seen: { tokens: Tokens | null } = { tokens: null }
  const Reader = defineComponent({
    setup() {
      seen.tokens = useGithubTokens()
      return () => h('i')
    },
  })
  return { get tokens() { return seen.tokens }, Reader }
}

describe('useGithubTokens override (#1163, the /ui module-state seam)', () => {
  beforeEach(() => {
    resetGithubTokensState()
    vi.clearAllMocks()
  })

  it('reads the module state outside a component and in a component without a provider', () => {
    const outside = useGithubTokens()
    const probe = captureTokens()
    const wrapper = mountBelow(() => {}, probe.Reader)
    expect(probe.tokens?.rows).toBe(outside.rows)
    wrapper.unmount()
  })

  it('reads the fixture below a provider, and the module rows are left as they were', () => {
    const before = JSON.stringify(useGithubTokens().rows)
    const probe = captureTokens()
    const wrapper = mountBelow(() => { provideGithubTokensFixture({ updates: { present: true, last4: '4f2a', rejected: true } }) }, probe.Reader)

    expect(probe.tokens?.rows).not.toBe(useGithubTokens().rows)
    expect(probe.tokens?.rows['github-updates']).toMatchObject({ present: true, last4: '4f2a', rejected: true })
    expect(probe.tokens?.rows['github-feedback'].present).toBe(false)
    expect(JSON.stringify(useGithubTokens().rows)).toBe(before)
    wrapper.unmount()
    expect(JSON.stringify(useGithubTokens().rows)).toBe(before)
  })

  it('a fixture action never reaches the Keychain, GitHub or the toaster; the app\'s own does', async () => {
    await useGithubTokens().load()
    expect(secretsMock.status).toHaveBeenCalled()
    vi.clearAllMocks()

    const tokens = createGithubTokensFixture({ updates: { present: true, last4: '4f2a' }, feedback: { present: true, last4: '9c1d' } })
    await tokens.load()
    await expect(tokens.save('github-updates', 'github_pat_x')).resolves.toBe(false)
    await tokens.test('github-updates')
    await tokens.checkOnOpen()
    await tokens.probeUpload('github-feedback')
    tokens.remove('github-updates')

    expect(secretsMock.status).not.toHaveBeenCalled()
    expect(secretsMock.set).not.toHaveBeenCalled()
    expect(secretsMock.remove).not.toHaveBeenCalled()
    expect(secretsMock.githubRequest).not.toHaveBeenCalled()
    expect(toastAddMock).not.toHaveBeenCalled()
    // the rows stay as they were built
    expect(tokens.rows['github-updates']).toMatchObject({ present: true, removed: false, valid: false, upload: 'idle' })
  })

  it('the fixture\'s showRow follows its own rows: the feedback row only for a stored Keychain token', () => {
    expect(createGithubTokensFixture().showRow('github-updates')).toBe(true)
    expect(createGithubTokensFixture().showRow('github-feedback')).toBe(false)
    expect(createGithubTokensFixture({ feedback: { present: true, last4: '9c1d' } }).showRow('github-feedback')).toBe(true)
    // and the module's rows decide for the app
    expect(showRow('github-feedback')).toBe(false)
  })
})
