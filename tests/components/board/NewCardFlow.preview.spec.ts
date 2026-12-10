import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { nextTick, ref } from 'vue'
import { toastAddMock } from '~/tests/mocks/nuxt-imports'
import NewCardFlow from '~/components/board/NewCardFlow.vue'
import { inCardTask } from '~/composables/useInCardAdding'
import { NEW_CARD_FLOW_PREVIEW_KEY, type NewCardFlowPreview } from '~/composables/useNewCardFlowPreview'

vi.mock('nuxt/app', () => ({ navigateTo: vi.fn(), useRoute: () => ({ query: {}, name: 'tasks' }) }))

type StoredTask = Record<string, unknown> & { id?: string; topic: string | null; activity: string | null }
const tasks = vi.hoisted(() => ({ list: [] as StoredTask[] }))
vi.mock('~/store/tasks', () => ({
  useTasksStore: () => ({ get tasks() { return tasks.list }, task: (id: string) => tasks.list.find((task) => task.id === id) }),
}))
const options = vi.hoisted(() => ({ topics: [] as string[], activities: [] as string[] }))
vi.mock('~/store/propertyOptions', () => ({
  usePropertyOptionsStore: () => ({
    get getTopicOptions() { return options.topics },
    get getActivityOptions() { return options.activities },
  }),
}))
vi.mock('~/store/notionConfig', () => ({ useNotionConfigStore: () => ({ config: null }) }))

const target = vi.hoisted(() => ({ source: 'local' as string }))
vi.mock('~/composables/useAddTarget', () => ({ useAddTarget: () => ({ defaultSource: { get value() { return target.source } } }) }))
// A store in memory: the create adds the task (calling `onAdd` first, as useTaskSync does), an edit changes it (#758)
const sync = vi.hoisted(() => ({ createTask: vi.fn(), editTask: vi.fn(), created: [] as StoredTask[] }))
vi.mock('~/composables/useTaskSync', () => ({ useTaskSync: () => ({ createTask: sync.createTask, editTask: sync.editTask }) }))
type OnAdd = { onAdd?: (task: StoredTask) => void } | undefined
function addStored(draft: Record<string, unknown>, options: OnAdd, id = `local_${sync.created.length + 1}`): StoredTask {
  const task = { ...draft, id } as StoredTask
  options?.onAdd?.(task)
  tasks.list.push(task)
  sync.created.push(task)
  return task
}
const errors = vi.hoisted(() => ({ handleError: vi.fn() }))
vi.mock('~/composables/useErrorHandler', () => ({ useErrorHandler: () => errors }))
vi.mock('~/composables/useTimeboxSuggestion', () => ({ useTimeboxSuggestion: () => ({ calculateSuggestion: () => null }) }))
vi.mock('~/composables/usePropertyOptionsSync', () => ({ usePropertyOptionsSync: () => ({ ensureOptionsAvailable: vi.fn() }) }))
const topicColor = vi.hoisted(() => ({ colors: {} as Record<string, string> }))
vi.mock('~/composables/useTopicColor', () => ({
  useTopicColor: () => ({ colorCodeFor: (topic: string | null, source: string) => (source === 'todoist' ? null : topicColor.colors[topic ?? ''] ?? null) }),
}))
vi.mock('~/composables/useIsDesktop', () => ({ useIsDesktop: () => ref(true), isPhoneNow: () => false }))

const stubs = {
  TaskCard: { props: ['task'], template: '<div class="task-face" :data-title="task.title" :data-topic="task.topic" :data-color="task.topicColorCode"><p class="task-title-text" /><div class="task-footer"><span class="chip" /></div></div>' },
  TopicMark: true,
  UIcon: true,
  // The real UButton is a Nuxt UI component the unit environment does not register: a native button with the same disabled behaviour.
  UButton: { props: ['disabled', 'color', 'variant', 'size'], template: '<button v-bind="$attrs" :disabled="disabled"><slot /></button>' },
  UPopover: { template: '<div><slot /><slot name="content" /></div>' },
  UInput: {
    props: ['modelValue'],
    emits: ['update:modelValue'],
    setup(_: unknown, { expose }: { expose: (e: Record<string, unknown>) => void }) {
      const inputRef = ref<HTMLInputElement | null>(null)
      expose({ inputRef })
      return { inputRef }
    },
    template: '<input ref="inputRef" :value="modelValue" v-bind="$attrs" @input="$emit(\'update:modelValue\', $event.target.value)" />',
  },
  UDrawer: true,
  // The combobox of Thema and Aktivität (#434): an input (its text is the search term), the step's values as buttons, a "create" button while a new value is offered
  UInputMenu: {
    name: 'UInputMenu',
    inheritAttrs: false,
    props: ['modelValue', 'searchTerm', 'items', 'createItem', 'placeholder'],
    emits: ['update:modelValue', 'update:searchTerm', 'create', 'highlight'],
    setup(_: unknown, { expose }: { expose: (e: Record<string, unknown>) => void }) {
      const inputRef = ref<HTMLInputElement | null>(null)
      expose({ inputRef })
      return { inputRef }
    },
    template: `<div class="combo">
      <input ref="inputRef" :value="searchTerm || modelValue || ''" :placeholder="placeholder" v-bind="$attrs" @input="$emit('update:searchTerm', $event.target.value)" />
      <button v-for="item in items" :key="item" type="button" class="combo-item" @click="$emit('update:modelValue', item)">{{ item }}</button>
      <button v-if="createItem" type="button" class="combo-create" @click="$emit('create', searchTerm)">create</button>
    </div>`,
  },
  Transition: { template: '<slot />' },
}

let w: VueWrapper
/** Mounts the card below a `/ui` start state (#1164), or bare: the app's card */
const mountFlow = (preview?: NewCardFlowPreview) => {
  w = mount(NewCardFlow, {
    global: { stubs, provide: preview ? { [NEW_CARD_FLOW_PREVIEW_KEY as symbol]: preview } : {} },
    attachTo: document.body,
  })
  return w
}
const stepKey = () => w.find('[data-testid="new-card-step"]').attributes('data-step')
const noWrites = () => {
  expect(sync.createTask).not.toHaveBeenCalled()
  expect(sync.editTask).not.toHaveBeenCalled()
  expect(toastAddMock).not.toHaveBeenCalled()
  expect(inCardTask.value).toBeNull()
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })) as unknown as typeof window.matchMedia
  tasks.list = [{ topic: 'Design', activity: 'Planung' }, { topic: 'Backend', activity: 'Entwicklung' }]
  options.topics = ['Backend', 'Design']
  options.activities = ['Entwicklung', 'Planung']
  target.source = 'local'
  sync.created = []
  sync.createTask.mockReset()
  sync.createTask.mockImplementation(async (draft: Record<string, unknown>, _source: string, options: OnAdd) => addStored(draft, options))
  sync.editTask.mockReset()
  sync.editTask.mockResolvedValue(true)
  errors.handleError.mockReset()
  toastAddMock.mockReset()
})
afterEach(() => {
  w?.unmount()
  vi.useRealTimers()
})

describe('NewCardFlow /ui start state (#1164)', () => {
  it('the app path: without a start state the create button creates the task', async () => {
    mountFlow()
    await w.get('[data-testid="new-card-title"]').setValue('Angebot schreiben')
    await w.get('[data-testid="new-card-confirm-title"]').trigger('click')
    await flushPromises()
    expect(sync.createTask).toHaveBeenCalledTimes(1)
  })

  it('on the title step with a typed title: the create button and Enter create nothing; the card walks on by itself', async () => {
    mountFlow({ title: 'Angebot Gartenhaus schreiben', step: 'title' })
    const field = w.get<HTMLTextAreaElement>('[data-testid="new-card-title"]')
    expect(field.element.value).toBe('Angebot Gartenhaus schreiben')
    expect(document.activeElement).not.toBe(field.element) // a sample never takes the page's focus
    await w.get('[data-testid="new-card-confirm-title"]').trigger('click')
    await flushPromises()
    expect(stepKey()).toBe('topic')
    noWrites()
  })

  it('opens on the given step with its answer; a pick, a skip and the save write nothing', async () => {
    mountFlow({ title: 'Angebot', step: 'timebox', topic: 'Design' })
    expect(stepKey()).toBe('timebox')
    const step = w.get('[data-testid="new-card-step"]')
    await step.trigger('keydown', { key: '1' })
    await vi.advanceTimersByTimeAsync(250)
    await nextTick()
    expect(stepKey()).toBe('notes')
    await w.get('[data-testid="new-card-notes"]').setValue('mit Pergola')
    await w.get('[data-testid="new-card-save"]').trigger('click')
    await w.get('[data-testid="new-card-flow"]').trigger('keydown', { key: 'Enter', metaKey: true })
    await flushPromises()
    noWrites()
    expect(w.emitted('saved')).toBeUndefined()
  })

  it('a step the board has nothing for falls back to the first step there is', () => {
    options.activities = []
    tasks.list = [{ topic: 'Design', activity: null }]
    mountFlow({ title: 'Angebot', step: 'activity' })
    expect(stepKey()).toBe('topic')
  })
})
