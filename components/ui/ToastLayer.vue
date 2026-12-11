<!--
@component ToastLayer
@kind primitive
@category overlay
@description The anchor of a modal layer for the app's toasts: while its modal is open, the one toaster renders inside it, so a keyboard or screen reader reaches a toast's action over an open dialog, sheet or drawer.
@usage
- `<ToastLayer :open="open" />`
- Inside the content of every modal shell (`TaskMorphShell`, `ResponsiveOverlay`, `AppDialog`, `NewCardFlow`'s drawer, `TopicEditorHost`, `CommandPalette`), last in its body
- A shell that is mounted only while open leaves `open` out
@avoid
- Not inside a non-modal popover or menu: they neither trap focus nor hide the page, and a toast inside one would close with it
- Never a second toaster: the app has one (`UApp`), this only tells it where to render
@responsibility
- Register its own element with `useToastLayer` while `open` is true and it is mounted; unregister as soon as `open` turns false (before the modal's leave animation ends, so the toast never fades out with it) and on unmount
- Lift the stale `aria-hidden` from the toast region once it lands here: reka's `hideOthers` (the `aria-hidden` package) marks every <body> child when the modal mounts, the toast region included, and the mark travels with the region into the modal. Only a mark that package set (`data-aria-hidden`) is lifted; its undo leaves a node alone whose attribute is gone
- Escape on a focused toast closes that toast only (spec #991): reka closes every toast and dismisses the modal on any Escape (both listen on `window`, the modal first). While this layer is on top, a capture listener on `window` takes an Escape whose target is inside one of its toasts, stops it there and closes that toast through its own close button, so the toast's `update:open` callbacks run as for any close. Escape anywhere else is untouched
- Render an empty `display: contents` element: no box, no gap in its parent's flex or grid; the toast viewport inside it is fixed-positioned, so the host must not be its reference box: a centred UModal is centred without `translate` (app.config.ts modal); a vaul drawer's transform is accepted (#991 spec). It carries `data-vaul-no-drag`, so a drag on a toast never moves or closes a drawer
- A layer opened later is on top (nested modals: the topic editor over the task sheet); closing it hands the toasts back to the layer below
-->
<template>
  <div ref="anchor" class="contents" data-toast-layer data-vaul-no-drag />
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { registerToastLayer, toastTarget, unregisterToastLayer } from '~/composables/useToastLayer'

defineOptions({ name: 'ToastLayer' })

const props = withDefaults(defineProps<{
  /** Whether the hosting modal is open; a host mounted only while open leaves it at the default. */
  open?: boolean
}>(), { open: true })

const anchor = ref<HTMLElement | null>(null)
const mounted = ref(false)

/** The marker reka's `hideOthers` (aria-hidden package) sets next to each `aria-hidden` it adds. */
const HIDE_OTHERS_MARKER = 'data-aria-hidden'

const liftStaleHiding = () => {
  for (const child of anchor.value?.children ?? []) {
    if (child.hasAttribute(HIDE_OTHERS_MARKER)) child.removeAttribute('aria-hidden')
  }
}
let observer: MutationObserver | undefined

/** Escape on a toast of the top layer closes that toast and reaches neither the modal nor the other toasts. */
const onEscape = (event: KeyboardEvent) => {
  const element = anchor.value
  if (event.key !== 'Escape' || !element || toastTarget.value !== element) return
  const toast = event.target instanceof Element ? event.target.closest('[data-slot="viewport"] > li') : null
  const close = toast && element.contains(toast) ? toast.querySelector<HTMLElement>('[data-slot="close"]') : null
  if (!close) return
  event.stopPropagation()
  close.click()
}

const sync = () => {
  const element = anchor.value
  if (!element) return
  if (props.open && mounted.value) registerToastLayer(element)
  else unregisterToastLayer(element)
}

onMounted(() => {
  mounted.value = true
  sync()
  if (anchor.value) {
    observer = new MutationObserver(liftStaleHiding)
    observer.observe(anchor.value, { childList: true })
  }
  window.addEventListener('keydown', onEscape, { capture: true })
})
watch(() => props.open, sync)
onBeforeUnmount(() => {
  observer?.disconnect()
  window.removeEventListener('keydown', onEscape, { capture: true })
  mounted.value = false
  if (anchor.value) unregisterToastLayer(anchor.value)
})
</script>
