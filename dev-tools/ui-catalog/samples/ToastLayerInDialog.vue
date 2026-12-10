<!--
@component UiCatalogToastLayerInDialog
@description The `/ui` stand-in of ToastLayer (#1164): an open AppDialog (whose body holds the real ToastLayer) with one fixture toast rendered into that layer, as the app's toaster renders a toast over an open dialog (#991).
@usage The entry `catalog/overlay/ToastLayer.catalog.ts` names it (`sample: 'ToastLayerInDialog'`); the stage passes `open`, the entry the dialog's title, description, body and footer, and `toast` (title, description, action label, colour, icon)
@responsibility
- Render the real AppDialog with the attributes and slots it is given; its ToastLayer is the place the toast lands in
- Render the toast with a toast provider of its own (reka `ToastProvider`, Nuxt UI `UToast`), never through the app's toaster: `useToast` is the app's one list (`useState('toasts')`), so a second `UToaster` would show and remove the app's toasts, and a toast added there would reach the real toaster. The stage takes the layer off the app's layer stack as soon as it registers, so the app's toaster never moves here
- Place the toast as the app's toaster places it: the viewport and toast classes of the merged `toaster` theme (`app.config.ts`), one toast, expanded, at the default position; it never closes by itself (no duration) and shows no countdown
- Its action and close button never run: the stage's activation guard closes the example instead (#1154 D3)
- Dev tool only: lives under dev-tools/ui-catalog/samples/, English chrome, semantic tokens, light only
-->
<template>
  <span ref="marker" hidden />
  <AppDialog v-bind="$attrs">
    <template v-for="(_, name) in $slots" :key="name" #[name]="slotProps">
      <slot :name="name" v-bind="slotProps ?? {}" />
    </template>
  </AppDialog>
  <ToastProvider :swipe-direction="'right'" :label="toasterLabel">
    <UToast
      v-if="layer"
      ref="toastEl"
      :open="true"
      :duration="Number.POSITIVE_INFINITY"
      :progress="false"
      :title="toast.title"
      :description="toast.description"
      :color="toast.color"
      :icon="toast.icon"
      :orientation="toast.action ? 'horizontal' : 'vertical'"
      :actions="toast.action ? [{ label: toast.action, color: 'neutral', variant: 'soft' }] : undefined"
      data-slot="base"
      data-front="false"
      data-collapsed="false"
      :class="ui.base()"
      :style="TOAST_STYLE"
    />
    <ToastPortal v-if="layer" :to="layer">
      <ToastViewport
        data-slot="viewport"
        data-expanded="true"
        :label="viewportLabel"
        :class="ui.viewport()"
        :style="{ '--scale-factor': '0.05', '--translate-factor': '-1px', '--gap': '-16px', '--front-height': `${height}px`, '--height': `${height + 16}px` }"
      />
    </ToastPortal>
  </ToastProvider>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { ToastPortal, ToastProvider, ToastViewport } from 'reka-ui'
import { useAppConfig } from '#imports'
import { tv } from '@nuxt/ui/runtime/utils/tv.js'
import { useLocale } from '@nuxt/ui/runtime/composables/useLocale.js'
import theme from '#build/ui/toaster'
import AppDialog from '~/components/ui/AppDialog.vue'

defineOptions({ name: 'UiCatalogToastLayerInDialog', inheritAttrs: false })

interface ToastFixture {
  title: string
  description?: string
  /** The label of the toast's one action (a soft neutral button, as the app's undo toasts). */
  action?: string
  color?: 'primary' | 'neutral' | 'success' | 'warning' | 'error' | 'info'
  icon?: string
}

const props = defineProps<{ toast: ToastFixture }>()

const { t } = useLocale()
const toasterLabel = t('toaster.label')
const viewportLabel = t('toaster.viewport')
const appConfig = useAppConfig() as { ui?: { toaster?: Record<string, unknown> } }
const ui = computed(() => tv({ extend: tv(theme), ...(appConfig.ui?.toaster ?? {}) })({ position: 'bottom-right', swipeDirection: 'right' }))

/** One toast, in front and expanded: the variables the app's toaster sets on its last toast. */
const TOAST_STYLE = {
  '--index': 0,
  '--before': 0,
  '--offset': 0,
  '--scale': '1',
  '--translate': 'calc(var(--offset) * var(--translate-factor))',
  '--transform': 'translateY(var(--translate)) scale(var(--scale))',
}

const toast = computed(() => props.toast)
const marker = ref<HTMLElement | null>(null)
const toastEl = ref<{ height?: number } | null>(null)
/** The dialog's ToastLayer element: the toast's viewport is portalled into it. */
const layer = ref<HTMLElement | null>(null)
const height = computed(() => Number(toastEl.value?.height ?? 0))

let observer: MutationObserver | undefined
function findLayer() {
  const stage = marker.value?.closest('[data-kd-stage]')
  const found = stage?.querySelector<HTMLElement>('[role="dialog"] [data-toast-layer]') ?? null
  if (found !== layer.value) layer.value = found
}

onMounted(() => {
  findLayer()
  const stage = marker.value?.closest('[data-kd-stage]')
  if (!stage) return
  // The dialog is portalled into the stage after this mounts, and reopens after an activation
  observer = new MutationObserver(findLayer)
  observer.observe(stage, { childList: true, subtree: true })
})
onBeforeUnmount(() => observer?.disconnect())
</script>
