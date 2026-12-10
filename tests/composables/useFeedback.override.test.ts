import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, h, type Component } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { resetFeedbackState, useFeedback, type Feedback } from '~/composables/useFeedback'
import { createFeedbackFixture, provideFeedbackFixture } from '~/dev-tools/ui-catalog/feedbackFixture'

const invokeMock = vi.fn()
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invokeMock(...args) }))
const openUrlMock = vi.fn()
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: (...args: unknown[]) => openUrlMock(...args) }))

/** Mounts a reader below a component whose setup runs `provider` (a catalog fixture's place). */
function readBelow(provider: () => void): { feedback: Feedback | null, unmount: () => void } {
  const seen: { feedback: Feedback | null } = { feedback: null }
  const Reader = defineComponent({ setup() { seen.feedback = useFeedback(); return () => h('i') } })
  const Provider = defineComponent({ setup() { provider(); return () => h(Reader as Component) } })
  const wrapper = mount(Provider)
  return { get feedback() { return seen.feedback }, unmount: () => wrapper.unmount() }
}

beforeEach(() => {
  setActivePinia(createPinia())
  resetFeedbackState()
  invokeMock.mockReset()
  openUrlMock.mockReset()
})
afterEach(() => {
  resetFeedbackState()
  vi.unstubAllGlobals()
})

describe('useFeedback override (#1165, the /ui module-state seam)', () => {
  it('the app path: outside a component and in one without a provider it is the one module-level dialog', () => {
    const outside = useFeedback()
    const probe = readBelow(() => {})
    outside.open()
    expect(probe.feedback?.isOpen.value).toBe(true)
    expect(probe.feedback?.step.value).toBe('form')
    outside.draft.title = 'Titel'
    expect(probe.feedback?.draft.title).toBe('Titel')
    probe.unmount()
  })

  it('below a fixture it is the fixture: its own draft, step and screenshot; the app\'s dialog stays closed and empty', () => {
    const app = useFeedback()
    const probe = readBelow(() => provideFeedbackFixture({ step: 'review', screenshot: 'flat' }))
    const feedback = probe.feedback!
    expect(feedback.isOpen.value).toBe(true)
    expect(feedback.step.value).toBe('review')
    expect(feedback.draft.title).not.toBe('')
    expect(feedback.flat.value?.path).toMatch(/\.png$/)
    expect(feedback.preview.value.description).toBe(feedback.draft.description)
    expect(app.isOpen.value).toBe(false)
    expect(app.draft.title).toBe('')
    expect(app.hasDraft.value).toBe(false)
    expect(app.flat.value).toBeNull()
    probe.unmount()
  })

  it('a fixture\'s send, relay send, browser open, capture and pick reach neither the endpoint, the Tauri command nor the opener', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const feedback = createFeedbackFixture({ step: 'review', route: 'relay', screenshot: 'flat' })
    await feedback.send()
    await feedback.sendViaRelay()
    await feedback.openInBrowser()
    await feedback.startCapture()
    await feedback.startPick()
    await feedback.finishAnnotate()
    feedback.toReview()
    feedback.toForm()
    feedback.discard()
    feedback.close()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(invokeMock).not.toHaveBeenCalled()
    expect(openUrlMock).not.toHaveBeenCalled()
    expect(feedback.sending.value).toBe(false)
    expect(feedback.isOpen.value).toBe(true)
    expect(feedback.step.value).toBe('review')
  })

  it('the send route decides the review the way the app\'s does: owner token, relay, prefilled link', () => {
    const owner = createFeedbackFixture({ step: 'review', route: 'token', screenshot: 'flat' })
    const relay = createFeedbackFixture({ step: 'review', route: 'relay', screenshot: 'flat' })
    const browser = createFeedbackFixture({ step: 'review', route: 'browser', screenshot: 'flat' })
    expect([owner, relay, browser].map(f => [f.sendRoute.value, f.canSend.value, f.screenshotDelivery.value])).toEqual([
      ['token', true, 'upload'], ['relay', false, 'relay'], ['browser', false, 'clipboard'],
    ])
    expect(browser.prefilled.value.url).toContain('https://github.com/')
    // the consent box is the sample's own: ticking it unlocks nothing outside it
    expect(relay.consentGiven.value).toBe(false)
    relay.setConsent(true)
    expect(relay.consentGiven.value).toBe(true)
    expect(useFeedback().consentGiven.value).toBe(false)
  })

  it('the annotator\'s marks and mask toggle are the sample\'s own: drawing, undo and clear never touch the app\'s strokes', () => {
    const app = useFeedback()
    const feedback = createFeedbackFixture({ step: 'annotate', screenshot: 'raw' })
    expect(feedback.annotations.value).toHaveLength(2)
    feedback.addAnnotation({ tool: 'arrow', x1: 1, y1: 2, x2: 30, y2: 40 })
    expect(feedback.annotations.value).toHaveLength(3)
    feedback.undoAnnotation()
    feedback.undoAnnotation()
    expect(feedback.annotations.value).toHaveLength(1)
    feedback.clearAnnotations()
    expect(feedback.annotations.value).toEqual([])
    feedback.setMaskPrivate(false)
    expect(feedback.maskPrivate.value).toBe(false)
    expect(app.annotations.value).toEqual([])
    expect(app.maskPrivate.value).toBe(true)
  })
})
