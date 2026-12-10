import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, inject, onMounted, ref, Teleport, type Component, type Ref } from 'vue'
import { portalTargetInjectionKey } from '@nuxt/ui/runtime/composables/usePortal.js'
import UiCatalogOverlayStage from '~/dev-tools/ui-catalog/OverlayStage.vue'
import { activationTarget, installStageDismissGuard } from '~/dev-tools/ui-catalog/stageGuard'
import { useIsDesktop } from '~/composables/useIsDesktop'
import { registerToastLayer, resetToastLayers, toastTarget } from '~/composables/useToastLayer'

/** UTheme only hands defaults to Nuxt UI components; the stub overlay below takes none. */
const UTheme = defineComponent({ setup: (_, { slots }) => () => slots.default?.() })

const confirmed = vi.fn()
const seenDesktop: boolean[] = []

/**
 * Stands for an app overlay: portals its panel where Nuxt UI would (the injected target), with a confirm button whose
 * handler would touch real data, a field, a radio, and a close path through `update:open`.
 */
const StubOverlay = defineComponent({
  props: { open: Boolean },
  emits: ['update:open'],
  setup(props, { emit }) {
    const target = inject(portalTargetInjectionKey) as Ref<string | HTMLElement>
    seenDesktop.push(useIsDesktop().value)
    return () => (props.open
      ? h(Teleport, { to: target.value }, h('div', { 'data-slot': 'content', 'role': 'dialog' }, [
          h('button', { 'data-testid': 'confirm', 'onClick': confirmed }, 'Trennen'),
          h('input', { 'data-testid': 'field' }),
          h('button', { 'role': 'radio', 'aria-checked': 'false', 'data-testid': 'radio', 'onClick': confirmed }, 'Ja'),
          h('a', { 'data-testid': 'self-close', 'onClick': (event: Event) => { event.preventDefault(); emit('update:open', false) } }, 'x'),
        ]))
      : null)
  },
})

function mountStage(props: Record<string, unknown> = {}, overlay: Component = StubOverlay): VueWrapper {
  return mount(defineComponent({
    setup: () => () => h('div', { 'data-kd-sample': 'Stub:variant:a' }, [
      h(UiCatalogOverlayStage, { kind: 'window', ...props }, { default: ({ bind }: { bind: Record<string, unknown> }) => h(overlay, bind) }),
    ]),
  }), { attachTo: document.body, global: { stubs: { UTheme } } })
}

const content = () => document.querySelector('[data-kd-stage-portal] [data-slot="content"]')

describe('UiCatalogOverlayStage (#1154)', () => {
  let wrapper: VueWrapper | undefined

  beforeEach(() => {
    // only the reopen timer: a faked clock would make Vue drop the test's clicks as older than their listeners
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }))
    confirmed.mockClear()
    seenDesktop.length = 0
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
    vi.useRealTimers()
    vi.unstubAllGlobals()
    resetToastLayers()
  })

  it('portals the overlay into a target inside the sample wrapper, never into <body>, and marks the stage open', async () => {
    wrapper = mountStage()
    await flushPromises()
    const panel = content()
    expect(panel).not.toBeNull()
    expect(panel!.closest('[data-kd-sample]')).not.toBeNull()
    expect(panel!.parentElement?.hasAttribute('data-kd-stage-portal')).toBe(true)
    expect(document.querySelector('[data-kd-stage]')!.hasAttribute('data-kd-stage-open')).toBe(true)
  })

  it('a click on a button never reaches its handler: it closes the example, which opens again after a beat', async () => {
    wrapper = mountStage()
    await flushPromises()
    document.querySelector<HTMLElement>('[data-testid="confirm"]')!.click()
    await flushPromises()
    expect(confirmed).not.toHaveBeenCalled()
    expect(content()).toBeNull()

    await vi.advanceTimersByTimeAsync(999)
    expect(content()).toBeNull()
    await vi.advanceTimersByTimeAsync(1)
    await flushPromises()
    expect(content()).not.toBeNull()
    // the new round is guarded the same way
    document.querySelector<HTMLElement>('[data-testid="confirm"]')!.click()
    expect(confirmed).not.toHaveBeenCalled()
  })

  it('Escape inside the stage closes the example and reaches no listener on the window', async () => {
    wrapper = mountStage()
    await flushPromises()
    const onWindow = vi.fn()
    window.addEventListener('keydown', onWindow)
    document.querySelector<HTMLElement>('[data-testid="field"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
    window.removeEventListener('keydown', onWindow)
    await flushPromises()
    expect(onWindow).not.toHaveBeenCalled()
    expect(content()).toBeNull()
    await vi.advanceTimersByTimeAsync(1000)
    await flushPromises()
    expect(content()).not.toBeNull()
  })

  it('typing and a radio choice stay inside the overlay: nothing closes', async () => {
    wrapper = mountStage()
    await flushPromises()
    const field = document.querySelector<HTMLInputElement>('[data-testid="field"]')!
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
    document.querySelector<HTMLElement>('[data-testid="radio"]')!.click()
    await flushPromises()
    expect(confirmed).toHaveBeenCalledTimes(1)
    expect(content()).not.toBeNull()
  })

  it('an overlay that asks to close itself (update:open false) stays open: the example is the stage\'s', async () => {
    wrapper = mountStage()
    await flushPromises()
    // `a` without href is no activation: the stub's own close path runs and emits update:open false
    document.querySelector<HTMLElement>('[data-testid="self-close"]')!.click()
    await flushPromises()
    expect(content()).not.toBeNull()
    expect(document.querySelector('[data-kd-stage]')!.hasAttribute('data-kd-stage-open')).toBe(true)
  })

  it('decides the breakpoint of its subtree: the phone form on a desktop window, and remounts on a change', async () => {
    wrapper = mountStage({ desktop: false })
    await flushPromises()
    expect(seenDesktop).toEqual([false])
    wrapper.unmount()

    wrapper = mountStage({ desktop: true })
    await flushPromises()
    expect(seenDesktop).toEqual([false, true])
  })

  it('takes a toast layer that registers inside it off the stack: the app\'s toaster never moves into a stage', async () => {
    const Layered = defineComponent({
      props: { open: Boolean },
      setup() {
        const target = inject(portalTargetInjectionKey) as Ref<HTMLElement>
        const anchor = ref<HTMLElement | null>(null)
        onMounted(() => registerToastLayer(anchor.value!))
        return () => h(Teleport, { to: target.value }, h('div', { 'data-slot': 'content' }, [h('div', { 'ref': anchor, 'data-toast-layer': '' })]))
      },
    })
    wrapper = mountStage({}, Layered as never)
    await flushPromises()
    expect(content()).not.toBeNull()
    expect(toastTarget.value).toBe(true)
  })

  it('shows a render error of its example inside the stage and keeps the example closed', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const Broken = defineComponent({ setup: () => () => { throw new Error('no fixture') } })
    wrapper = mountStage({}, Broken)
    await flushPromises()
    const stage = document.querySelector('[data-kd-stage]')!
    expect(stage.querySelector('[role="alert"]')?.textContent).toContain('no fixture')
    expect(stage.hasAttribute('data-kd-stage-open')).toBe(false)
    vi.advanceTimersByTime(2000)
    await flushPromises()
    expect(stage.querySelector('[data-kd-stage-cast]')).toBeNull()
  })

  it('hands back focus an overlay took by itself, but keeps focus a pointer or key brought', async () => {
    wrapper = mountStage()
    await flushPromises()
    const field = document.querySelector<HTMLInputElement>('[data-testid="field"]')!
    field.focus()
    expect(document.activeElement).not.toBe(field)

    field.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    field.focus()
    expect(document.activeElement).toBe(field)
  })

  it('keeps a self-focus it hands back from the document: reka runs a page scan per open layer for every focusin that gets there (#1181)', async () => {
    wrapper = mountStage()
    await flushPromises()
    const field = document.querySelector<HTMLInputElement>('[data-testid="field"]')!
    const seen = vi.fn()
    document.addEventListener('focusin', seen)
    try {
      field.focus()
      expect(seen).not.toHaveBeenCalled()
      expect(document.activeElement).not.toBe(field)

      // a focus the user brought is no self-focus: it still reaches the document, as reka and the guard expect
      field.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
      field.focus()
      expect(seen).toHaveBeenCalledTimes(1)
      expect(document.activeElement).toBe(field)
    }
    finally {
      document.removeEventListener('focusin', seen)
    }
  })
})

describe('activationTarget (#1154, D3)', () => {
  const root = document.createElement('div')
  root.innerHTML = `
    <button id="b"><span id="inner">Go</span></button>
    <a id="link" href="/x">Link</a>
    <div role="menuitem" id="item">Item</div>
    <div role="menuitemcheckbox" id="check">Check</div>
    <div role="option" id="option">Option</div>
    <button role="radio" id="radio">Radio</button>
    <button role="combobox" id="combo">Combo</button>
    <div role="menuitem" aria-haspopup="menu" id="sub">Sub</div>
    <button aria-haspopup="dialog" id="popup">Mehr</button>
    <input id="input">
    <a id="anchor">no href</a>`
  const $ = (id: string) => root.querySelector(`#${id}`)

  it('a button (from its inner text too), a link, a menu item and an option are activations', () => {
    for (const id of ['b', 'link', 'item', 'check', 'option']) expect(activationTarget($(id), root), id).not.toBeNull()
    expect(activationTarget($('inner'), root)).toBe($('b'))
  })

  it('a radio, a combobox, a submenu trigger, a field and a bare anchor are not', () => {
    for (const id of ['radio', 'combo', 'sub', 'input', 'anchor']) expect(activationTarget($(id), root), id).toBeNull()
  })

  it('a popup trigger opens a part of the overlay on a stage, but is an activation for a block with inertActions (#1165): its popup would portal to <body>', () => {
    expect(activationTarget($('popup'), root)).toBeNull()
    expect(activationTarget($('popup'), root, { popups: true })).toBe($('popup'))
    expect(activationTarget($('sub'), root, { popups: true })).not.toBeNull()
    // a radio, a combobox and a field stay selections there too
    for (const id of ['radio', 'combo', 'input']) expect(activationTarget($(id), root, { popups: true }), id).toBeNull()
  })

  it('nothing outside the root counts', () => {
    expect(activationTarget(document.createElement('button'), root)).toBeNull()
  })
})

describe('installStageDismissGuard (#1154)', () => {
  let release: (() => void) | undefined
  afterEach(() => {
    release?.()
    document.body.innerHTML = ''
  })

  const outside = () => {
    const event = new CustomEvent('dismissableLayer.pointerDownOutside', { bubbles: false, cancelable: true })
    document.body.dispatchEvent(event)
    return event
  }

  it('cancels an outside dismissal while every open layer is on a stage', () => {
    document.body.innerHTML = '<div data-kd-stage><div data-dismissable-layer></div></div><div data-kd-stage><div data-dismissable-layer></div></div>'
    release = installStageDismissGuard()
    expect(outside().defaultPrevented).toBe(true)
  })

  it('leaves it alone while a layer of the page itself is open, and after its release', () => {
    document.body.innerHTML = '<div data-kd-stage><div data-dismissable-layer></div></div><div data-dismissable-layer></div>'
    release = installStageDismissGuard()
    expect(outside().defaultPrevented).toBe(false)

    document.body.innerHTML = '<div data-kd-stage><div data-dismissable-layer></div></div>'
    release()
    release = undefined
    expect(outside().defaultPrevented).toBe(false)
  })

  it('an Escape outside every stage closes no staged layer; one in a page layer on top passes', () => {
    document.body.innerHTML = '<button id="page"></button><div data-kd-stage><div data-dismissable-layer></div></div>'
    release = installStageDismissGuard()
    const escape = () => {
      const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      document.getElementById('page')!.dispatchEvent(event)
      return event
    }
    expect(escape().defaultPrevented).toBe(true)
    document.body.insertAdjacentHTML('beforeend', '<div data-dismissable-layer></div>')
    expect(escape().defaultPrevented).toBe(false)
  })
})
