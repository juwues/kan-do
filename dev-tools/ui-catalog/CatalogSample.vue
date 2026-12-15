<!--
@component UiCatalogSample
@description One live sample of a component on `/ui`: the real component with the props and default slot of an entry example, from plain data or a fixture. An overlay entry shows open on its stage.
@usage
- `<UiCatalogSample :component="Button" sample-key="UButton:state:disabled" :props="{ disabled: true }" slot-text="Save" />`
@responsibility
- Render the component with `v-bind` of the resolved props and the slot text; the component is the one the app uses, never a copy
- Mark the wrapper `data-kd-sample="<component>:<group>:<id>"`; the fingerprint spec (tests/e2e/ui-catalog.spec.ts) records the computed styles of its first child (of the host frame `data-kd-board-host` for a hosted sample: the component, never the frame; of the overlay's own content element for a staged one, never the stage)
- A tile preview (`preview`) is the same sample marked `data-kd-preview` instead: it repeats a sample of the component's page, so the fingerprint and the sample counts skip it; a staged one renders the stage's tile form (the overlay alone)
- Mark the samples of a state with `data-kd-state` (a content case has none, #1197); `focus` ones: the spec focuses them before it records (a focus ring exists only while focused)
- Entries with a `host` render inside it (UiCatalogBoardHost: throwaway Pinia with the demo board, #77) and receive the `tasks` of `demoTasks`; `hostWide` (#1163) makes its frame as wide as the sheet
- A `fixture` runs inside the sample (and its host), so it reads and seeds the sample's own stores; its props go over the entry's
- An entry with `stage` (#1154) renders inside UiCatalogOverlayStage, open (an example's own `content` merged over the stage's defaults): a menu gets its skeleton ground as its default slot (the anchor it opens at; the `card-tap` ground's cast is the card's `.task-wrapper`, #1303), `slots` fill named slots with one paragraph each, `actions` fill the footer with buttons (the last one primary); the stage's breakpoint is the viewport choice (390 px: the phone form), else the window's
- An example with `scene: 'card-layer'` (#1155) renders the component as a layer over a fixture card (UiCatalogCardLayerScene); `replay` marks it `data-kd-motion` instead of `data-kd-sample` (no resting look to fingerprint) and adds a Replay button that mounts the host and the fixture again, so the animation plays from its start
- `inertActions` (#1162): a click (also from Enter or Space) on a button, link or popup trigger inside the sample never reaches its handler (a popup would portal to <body>, #1165), so a block whose handler reaches app state beyond its fixture stays a look; focus and hover stay
- Resolve `{ $t: key }` copy with the active app locale, so the language toggle switches the sample copy and nothing else
-->
<template>
  <div
    :class="stage || (hostWide && !preview) ? 'block w-full min-w-0' : hostWide ? 'block w-176 shrink-0' : replay && !preview ? 'inline-flex max-w-full min-w-0 flex-col items-start gap-3' : 'inline-flex max-w-full min-w-0 items-center *:max-w-full'"
    :data-kd-sample="preview || replay ? undefined : sampleKey"
    :data-kd-motion="replay && !preview ? sampleKey : undefined"
    :data-kd-preview="preview ? sampleKey : undefined"
    :data-kd-state="state || undefined"
    @click.capture="onClickCapture"
  >
    <UiCatalogOverlayStage v-if="stage" v-slot="{ bind }" :kind="stage" :desktop="stageDesktop" :opens="opens" :tile="preview" :scroll-end="scrollEnd">
      <HostScope v-slot="{ tasksFor }" :host="host">
        <FixtureScope v-slot="{ fixtureProps }" :fixture="fixture" :context="fixtureContext">
          <div data-kd-stage-inline :class="[stage === 'menu' && opens === 'mount' && !host ? 'w-96 max-w-full overflow-hidden rounded-lg bg-default shadow-lg ring-1 ring-default' : 'contents', { 'task-wrapper': ground === 'card-tap' }]">
            <component :is="component" v-bind="{ ...resolvedProps, ...stageContent, ...(demoTasks ? { tasks: tasksFor(demoTasks) } : {}), ...fixtureProps, ...castBind(bind) }">
              <template v-if="stage === 'menu' && opens !== 'mount'" #default>
                <UiCatalogSkeleton :kind="ground ?? 'trigger'" />
              </template>
              <template v-for="(text, name) in resolvedSlots" :key="name" #[name]>
                <p class="text-sm text-default" :class="{ 'max-w-64 p-4': name === 'content' }">{{ text }}</p>
              </template>
              <template v-if="resolvedActions.length" #footer>
                <UButton
                  v-for="(label, index) in resolvedActions" :key="index"
                  :color="index === resolvedActions.length - 1 ? 'primary' : 'neutral'"
                  :variant="index === resolvedActions.length - 1 ? 'solid' : 'soft'"
                  :label="label"
                />
              </template>
            </component>
          </div>
        </FixtureScope>
      </HostScope>
    </UiCatalogOverlayStage>
    <UiCatalogBoardHost v-else-if="host === 'board'" :key="replays" v-slot="{ tasksFor }" :wide="hostWide ? (preview ? 'tile' : true) : undefined">
      <FixtureScope v-slot="{ fixtureProps }" :fixture="fixture" :context="fixtureContext">
        <UiCatalogCardLayerScene
          v-if="scene === 'card-layer'"
          :layer="component" :task="fixtureProps.task as Task" :layer-props="(fixtureProps.layer as Record<string, unknown> | undefined)" :clip="replay"
        />
        <component :is="component" v-else v-bind="{ ...resolvedProps, ...(demoTasks ? { tasks: tasksFor(demoTasks) } : {}), ...fixtureProps }" />
      </FixtureScope>
    </UiCatalogBoardHost>
    <FixtureScope v-else v-slot="{ fixtureProps }" :fixture="fixture" :context="fixtureContext">
      <component :is="component" v-bind="{ ...resolvedProps, ...fixtureProps }">
        <UButton v-if="trigger && resolvedSlot !== undefined" color="neutral" variant="outline">{{ resolvedSlot }}</UButton>
        <template v-else-if="resolvedSlot !== undefined">{{ resolvedSlot }}</template>
      </component>
    </FixtureScope>
    <UButton v-if="replay && !preview" color="neutral" variant="outline" size="sm" icon="i-ph-arrow-counter-clockwise" label="Replay" @click="replays += 1" />
  </div>
</template>

<script setup lang="ts">
import { computed, defineComponent, h, ref, type Component, type PropType } from 'vue'
import { useI18n } from 'vue-i18n'
import { useMediaQuery } from '@vueuse/core'
import { DESKTOP_QUERY } from '~/composables/useIsDesktop'
import type { CatalogDemoTasks, CatalogGround, CatalogHost, CatalogOpens, CatalogProps, CatalogScene, CatalogStage, I18nRef } from '~/catalog/types'
import type { Task } from '~/types/task'
import UiCatalogBoardHost from './BoardSampleHost.vue'
import UiCatalogCardLayerScene from './CardLayerScene.vue'
import UiCatalogOverlayStage from './OverlayStage.vue'
import UiCatalogSkeleton from './Skeleton.vue'
import { resolveProps, resolveSlot } from './catalogModel'
import { withStageContent } from './stageTheme'
import { activationTarget } from './stageGuard'
import type { CatalogFixture } from './useCatalog'

defineOptions({ name: 'UiCatalogSample' })

const props = defineProps<{
  component: Component
  sampleKey: string
  props?: CatalogProps
  slotText?: string | I18nRef
  state?: string
  open?: boolean
  trigger?: boolean
  host?: CatalogHost
  /** The entry's `hostWide`: the board host's frame is as wide as the sheet. */
  hostWide?: boolean
  demoTasks?: CatalogDemoTasks
  /** The fixture of the example, already loaded (useCatalog). */
  fixture?: CatalogFixture
  /** A layer over a fixture card (#1155), and a one-shot animation with a Replay button: see `CatalogExample`. */
  scene?: CatalogScene
  replay?: boolean
  /** Tile preview: the same sample, outside the fingerprint. */
  preview?: boolean
  /** Overlay entries (#1154): the stage the example opens on, and its parts. */
  stage?: CatalogStage
  opens?: CatalogOpens
  ground?: CatalogGround
  slots?: Record<string, string | I18nRef>
  actions?: (string | I18nRef)[]
  /** The example's `scrollEnd`: the stage scrolls the overlay's body to its end once it is open. */
  scrollEnd?: boolean
  /** The page's viewport choice: `mobile` renders a stage's overlay in its phone form. */
  viewport?: 'desktop' | 'mobile'
  /** The entry's Nuxt UI theme: an example's own `content` is merged over the stage defaults of that theme. */
  theme?: string
  /** The entry's `inertActions`: a click on a button or link does nothing. */
  inertActions?: boolean
}>()

/** `inertActions`: the activation never reaches the component (a link does not navigate either). */
function onClickCapture(event: MouseEvent) {
  if (!props.inertActions || !(event.currentTarget instanceof Element) || !activationTarget(event.target, event.currentTarget, { popups: true })) return
  event.preventDefault()
  event.stopPropagation()
}

/**
 * Runs the fixture during its own setup, below the sample host: a store the fixture resolves is the sample's Pinia, not
 * the app's (`inject` in the host itself would still find the app's). The props are built once; a locale switch
 * re-renders the copy an entry gives by key, a fixture's own text stays as built.
 */
const FixtureScope = defineComponent({
  name: 'UiCatalogFixtureScope',
  props: {
    fixture: { type: Function as PropType<CatalogFixture>, default: undefined },
    context: { type: Object as PropType<Parameters<CatalogFixture>[0]>, required: true },
  },
  setup(scopeProps, { slots }) {
    const fixtureProps = scopeProps.fixture ? scopeProps.fixture(scopeProps.context) : {}
    return () => slots.default?.({ fixtureProps })
  },
})

/** The board host for an entry with `host: 'board'`, else nothing around the slot (a stage's cast takes either). */
const NO_TASKS = (): Task[] => []
const HostScope = defineComponent({
  name: 'UiCatalogHostScope',
  props: { host: { type: String as PropType<CatalogHost>, default: undefined } },
  setup(scopeProps, { slots }) {
    return () => (scopeProps.host === 'board'
      ? h(UiCatalogBoardHost, null, { default: (slotProps: { tasksFor: (kind: CatalogDemoTasks) => Task[] }) => slots.default?.(slotProps) })
      : slots.default?.({ tasksFor: NO_TASKS }))
  },
})

/** Replay (#1155): the board host and the fixture inside it mount again, so a one-shot animation plays from its start. */
const replays = ref(0)

/**
 * The stage's bind for the cast: a `mount` stage listens for `close`, which only a component that declares it gets (a
 * component with a fragment root, such as NewDayRecap's teleport, would warn about the listener it cannot place).
 */
function castBind(bind: Record<string, unknown>): Record<string, unknown> {
  if (!('onClose' in bind)) return bind
  const emits = (props.component as { emits?: string[] | Record<string, unknown> }).emits
  const declared = Array.isArray(emits) ? emits.includes('close') : !!emits && 'close' in emits
  if (declared) return bind
  const { onClose: _onClose, ...rest } = bind
  return rest
}

const { t, locale } = useI18n()
const fixtureContext = computed(() => ({ t, locale: locale.value }))
const resolvedProps = computed(() => {
  const resolved = resolveProps(props.props, t)
  return props.open ? { ...resolved, open: true } : resolved
})
const resolvedSlot = computed(() => resolveSlot(props.slotText, t))
/** A staged example that places its menu itself keeps the stage's quiet handling under its own placement. */
const stageContent = computed(() => {
  const content = props.stage ? withStageContent(props.theme, resolvedProps.value.content) : undefined
  return content ? { content } : {}
})
const resolvedSlots = computed(() => Object.fromEntries(Object.entries(props.slots ?? {}).map(([name, text]) => [name, resolveSlot(text, t)])))
const resolvedActions = computed(() => (props.actions ?? []).map(label => resolveSlot(label, t) ?? ''))

// The stage's breakpoint: the 390 px choice is the phone form whatever the window; the desktop choice follows the window (a phone window cannot show the desktop form)
const windowDesktop = useMediaQuery(DESKTOP_QUERY)
const stageDesktop = computed(() => props.viewport !== 'mobile' && windowDesktop.value)
</script>

<style>
/* A sample holds the nudge's countdown at its start (#1155): the layer would otherwise leave itself after 8 s, and a sample has no resting look once it is gone */
[data-kd-sample] .nudge__bar,
[data-kd-preview] .nudge__bar {
  animation-play-state: paused !important;
}
</style>
