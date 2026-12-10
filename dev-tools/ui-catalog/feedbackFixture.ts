/**
 * @module feedbackFixture
 * @description The feedback fixture of the `/ui` catalog (#1165): a `Feedback` (the return type of `useFeedback`) with a fixed
 * draft, a fixture screenshot and a chosen step and send route, provided under `FEEDBACK_OVERRIDE_KEY` to the sample below
 * it. FeedbackDialog and FeedbackAnnotator render from it; the app's draft, its token check, its capture and its relay stay
 * untouched, and nothing is sent.
 * @responsibility
 * - The draft, the screenshot (a canvas drawn like a small board, `fixtureScreenshot`), the marks and the consent tick are the
 *   sample's own refs; drawing a mark, undoing it, clearing, the mask toggle and the consent box work on them and on nothing else
 * - The review lines come from the app's own pure builders (`previewLines`, `buildIssueBody`, `buildPrefilledUrl`) over the
 *   fixture draft, so the review shows exactly what the app would send
 * - Every other action does nothing: `open`, `close`, `send`, `sendViaRelay`, `openInBrowser`, `startCapture`, `startPick`, the
 *   step buttons; `captureAvailable` is true so the screenshot block shows on the web too
 * - Call inside a component setup only (a fixture runs in the sample's setup): `provide` needs one
 *
 * Dev only, like everything under `dev-tools/ui-catalog/`.
 */
import { computed, provide, reactive, readonly, ref, shallowRef } from 'vue'
import { FEEDBACK_OVERRIDE_KEY, type Feedback, type FeedbackStep, type SendProblem, type SendRoute } from '~/composables/useFeedback'
import { buildIssueBody, previewLines } from '~/lib/feedback/buildIssueBody'
import { buildPrefilledUrl } from '~/lib/feedback/trimPrefilledUrl'
import { DESCRIPTION_MAX, TITLE_MAX, type ElementInfo, type IssueBodyInput, type ScreenshotDelivery } from '~/lib/feedback/types'
import type { Annotation } from '~/lib/feedback/flattenCanvas'

/**
 * A screenshot stand-in: a canvas drawn like a small board, which `drawImage` takes like an `ImageBitmap` (width, height).
 * Each call draws a new one, so a sample never shares a bitmap with another.
 */
export function fixtureScreenshot(): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = 640
  canvas.height = 360
  const ctx = canvas.getContext('2d')
  if (ctx) {
    ctx.fillStyle = '#f4f4f2'
    ctx.fillRect(0, 0, 640, 360)
    for (let column = 0; column < 3; column++) {
      ctx.fillStyle = '#e4e4e0'
      ctx.fillRect(24 + column * 200, 24, 184, 312)
      for (let card = 0; card < 3; card++) {
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(36 + column * 200, 48 + card * 88, 160, 72)
      }
    }
  }
  return canvas
}

/** The marks the fixture screenshot carries: a rectangle around a card and a redaction. */
export const FIXTURE_MARKS: Annotation[] = [
  { tool: 'rect', x1: 230, y1: 44, x2: 400, y2: 126 },
  { tool: 'redact', x1: 436, y1: 136, x2: 590, y2: 190 },
]

const FIXTURE_ELEMENT: ElementInfo = {
  chain: ['TaskCard'],
  testId: 'task-card',
  selector: '#column-open > article:nth-of-type(2)',
  rect: { x: 236, y: 184, width: 320, height: 96 },
  taskId: null,
}

const FIXTURE_TITLE = 'Karte springt beim Verschieben'
const FIXTURE_DESCRIPTION = 'Wenn ich eine Karte von Offen nach Jetzt ziehe, springt sie kurz zurück, bevor sie liegen bleibt.'

export interface FeedbackFixtureOptions {
  step?: FeedbackStep
  /** How the report would leave: the owner's token, the relay or the prefilled GitHub link (default `relay`). */
  route?: SendRoute
  /** The draft holds a title, a description and a picked element (default true); false: the empty form. */
  filled?: boolean
  /** The screenshot: none, the raw capture with its marks (the annotate step), or the flattened image (default `none`). */
  screenshot?: 'none' | 'raw' | 'flat'
  /** The last send failed with this problem. */
  problem?: SendProblem | null
}

/** Builds the fixture's `Feedback` (exported for its tests; samples use `provideFeedbackFixture`). */
export function createFeedbackFixture({ step = 'form', route = 'relay', filled = true, screenshot = 'none', problem = null }: FeedbackFixtureOptions = {}): Feedback {
  const draft = reactive({
    title: filled ? FIXTURE_TITLE : '',
    description: filled ? FIXTURE_DESCRIPTION : '',
    element: (filled ? FIXTURE_ELEMENT : null) as ElementInfo | null,
    include: { element: true, environment: true, version: true, log: true, taskTitle: false, screenshot: true },
  })
  const stepRef = ref<FeedbackStep>(step)
  const canvas = screenshot === 'none' ? null : fixtureScreenshot()
  const rawShot = shallowRef(screenshot === 'raw' ? (canvas as unknown as ImageBitmap) : null)
  const flat = shallowRef(screenshot === 'flat'
    ? { bitmap: canvas as unknown as ImageBitmap, blob: new Blob([], { type: 'image/png' }), path: 'feedback/2026/11/fixture.png' }
    : null)
  const annotations = ref<Annotation[]>(screenshot === 'none' ? [] : FIXTURE_MARKS.map(mark => ({ ...mark })))
  const maskPrivate = ref(true)
  const consentGivenAt = ref<string | null>(null)
  const environment = ref({ route: '/tasks', viewport: { width: 1280, height: 800 }, locale: 'de' })
  const versionInfo = ref({ version: '0.27.0', os: 'macOS' })

  const canSend = route === 'token'
  const delivery: ScreenshotDelivery = route === 'relay' ? 'relay' : canSend ? 'upload' : 'clipboard'
  const wantsImage = computed(() => !!flat.value && draft.include.screenshot)
  const input = (): IssueBodyInput => {
    const result: IssueBodyInput = { description: draft.description }
    if (draft.element && draft.include.element) result.element = draft.element
    if (draft.include.environment) result.environment = environment.value
    if (draft.include.version) result.versionInfo = versionInfo.value
    if (flat.value && draft.include.screenshot) result.screenshot = { delivery, path: flat.value.path }
    return result
  }
  const trimmedTitle = computed(() => draft.title.trim())
  const titleValid = computed(() => trimmedTitle.value.length > 0 && trimmedTitle.value.length <= TITLE_MAX)
  const nothing = () => {}
  const nothingAsync = async () => {}

  return {
    isOpen: readonly(ref(true)),
    step: readonly(stepRef),
    draft,
    picking: readonly(ref(false)),
    sending: readonly(ref(false)),
    problem: readonly(ref<SendProblem | null>(problem)),
    tokenState: readonly(ref(canSend ? 'present' : 'absent')),
    tokenSource: readonly(ref('keychain')),
    titleValid,
    taskTitle: computed(() => ''),
    hasDraft: computed(() => filled || !!flat.value || !!rawShot.value),
    canUndoDiscard: computed(() => false),
    body: computed(() => buildIssueBody(input())),
    preview: computed(() => previewLines(input())),
    prefilled: computed(() => buildPrefilledUrl(trimmedTitle.value, input())),
    canSend: computed(() => canSend),
    sendRoute: computed<SendRoute>(() => route),
    screenshotDelivery: computed(() => delivery),
    wantsImage,
    sendsWithoutImage: computed(() => false),
    contextSummary: computed(() => ['v0.27.0', 'macOS', '/tasks'].join(', ')),
    limits: { title: TITLE_MAX, description: DESCRIPTION_MAX },
    consentGiven: computed(() => consentGivenAt.value !== null),
    setConsent: (given: boolean) => { consentGivenAt.value = given ? (consentGivenAt.value ?? 'fixture') : null },
    open: nothing,
    close: nothing,
    discard: nothing,
    undoDiscard: nothing,
    startPick: nothingAsync,
    onDialogLeft: nothingAsync,
    toReview: nothingAsync,
    toForm: nothing,
    send: nothingAsync,
    sendViaRelay: nothingAsync,
    openInBrowser: nothingAsync,
    startCapture: nothingAsync,
    setMaskPrivate: (value: boolean) => { maskPrivate.value = value },
    toAnnotate: nothing,
    addAnnotation: (mark: Annotation) => { annotations.value = [...annotations.value, mark] },
    undoAnnotation: () => { annotations.value = annotations.value.slice(0, -1) },
    clearAnnotations: () => { annotations.value = [] },
    removeScreenshot: nothing,
    finishAnnotate: nothingAsync,
    rawShot: computed(() => rawShot.value),
    flat: computed(() => flat.value),
    annotations: readonly(annotations),
    maskPrivate: readonly(maskPrivate),
    capturePending: readonly(ref(false)),
    captureFailure: readonly(ref(null)),
    sendPhase: readonly(ref('idle')),
    uploadDenied: readonly(ref(false)),
    clipboardFailed: readonly(ref(false)),
    captureAvailable: true,
    environment: readonly(environment),
    versionInfo: readonly(versionInfo),
    logTail: readonly(ref('')),
  }
}

/** Provides a feedback fixture to the sample below the calling setup (a catalog fixture's body). */
export function provideFeedbackFixture(options: FeedbackFixtureOptions = {}): Feedback {
  const feedback = createFeedbackFixture(options)
  provide(FEEDBACK_OVERRIDE_KEY, feedback)
  return feedback
}
