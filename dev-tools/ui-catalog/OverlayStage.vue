<!--
@component UiCatalogOverlayStage
@description One example of an overlay entry on `/ui`, open (#1154, D1 "1B 2C 3B", D2): a clipped frame that stands for the page under the overlay, with the real overlay portalled into it. Menus, popovers and tooltips sit over a grey skeleton of their ground (`menu`); dialogs, sheets and drawers in a 1:1 window crop with a skeleton page and the scrim (`window`); on an overview tile the overlay alone, pinned top left (`tile`).
@usage <UiCatalogOverlayStage kind="menu" ground="trigger" :desktop="true" v-slot="{ bind }"><UDropdownMenu v-bind="bind" :items="items"><UiCatalogSkeleton kind="trigger" /></UDropdownMenu></UiCatalogOverlayStage>; rendered by UiCatalogSample for an entry with `stage`
@responsibility
- Provide Nuxt UI's portal target (`portalTargetInjectionKey`) with an element inside the stage, so every overlay below renders inside the sample's `data-kd-sample` wrapper (the scroll guard and the axe exclude cover it), never in <body>; the cast mounts only once that element exists
- Wrap the overlay in a `UTheme` with the stage defaults of `stageTheme.ts` (not modal, no auto-focus, no outside dismissal, menus placed by their anchor alone). A component that passes such a prop itself keeps its own value (UTheme defaults only fill what is not passed): the page-wide guard of `stageGuard.ts` covers the outside dismissal for those, and a context menu is pinned by the stage
- Open the overlay as the entry says (`opens`): pass `open: true` and keep it (`open`: a close the overlay asks for itself, `update:open` false, is not taken: a tooltip closes when another one opens, a menu when its trigger is pressed, and the stage's examples stay open side by side), dispatch the synthetic right-click a context menu opens from at the ground (`contextmenu`, from the corner button with `at: 'corner'`), or render it as is and close on `close` (`mount`)
- Keep it inert (D3): a click (also from Enter or Space) on a button, link, menu item or list option inside the stage never reaches the component's handler: it closes the example, which reopens after `REOPEN_MS`; Escape inside the stage does the same and closes nothing else; typing, choosing a radio or checkbox and hover still work
- Show a render error of its example inside the stage (`role="alert"`) and keep the example closed; the rest of the page renders on
- Never take the page's focus: focus that lands inside the stage without a pointer press, a key inside it or a Tab is handed back (an overlay that focuses itself on mount, ResponsiveOverlay's drawer); that `focusin` stops at the stage (#1181): reka runs one page scan per open layer for every `focusin` that reaches the document, which made the one-page view's time to ready grow with the square of the stages
- Never move app state: the app's one toaster is not moved into a stage (a `ToastLayer` inside the stage is taken off the layer stack as soon as it registers)
- Decide the breakpoint of its subtree (`DESKTOP_OVERRIDE_KEY` of `useIsDesktop`), so the 390 px choice shows a sheet's phone form on a desktop window; a change remounts the overlay (ResponsiveOverlay freezes its form while open)
- Frame: a containing block that clips (`overflow: clip`, `contain: paint`), so no overlay paints outside its stage or over the sticky top bar, the search panel or the phone drawer of the catalog. Menu stage: a muted frame as tall as the open menu needs (a ResizeObserver on the menu, no polling; a mounted inline cast without a ground, such as NewCardFlow's card, down to the menu's bottom, or the cast plus a drawer under it); its menus are placed by their anchor alone, never shifted or flipped against the window (`avoidCollisions: false`; reka would measure the window, so a stage below the fold showed its menu cut off), and a context menu is pinned at its point inside the stage (reka keeps that point in window coordinates, so it would hang where the card was after a scroll), further left when the menu would cross the stage's right edge. Window stage: 520 px high (760 px for the phone form, about a phone's visible height, so a page-like moment such as the recap fits). Tile: no ground, no scrim, no observer
- `scrollEnd` (an example's flag): once the overlay is open its body scrolls to the end, for a tall dialog whose point is below the fold (#1165: the consent box, the send error)
- A centred dialog's width and its maximum height are the stage's, not the window's (#1165: a tall dialog scrolls its body inside the crop, title and footer in view)
- Accepted exception (#1151, user 2026-12-10): a card-shaped overlay (a dialog, a menu panel) sits on the component's white sheet, against DESIGN.md "never a sheet on a sheet": the stage is a catalog stage, not app UI. Not a DESIGN.md rule; it holds for `/ui` alone
- Accepted trade-offs: media queries inside an overlay follow the window, not the stage (at the 390 px choice on a desktop window a dialog keeps its desktop max-width and spacing; its width alone is capped to the stage); a drawer stage sets the browser bar tint (`theme-color`) while mounted, as in the app; while a menu of the catalog page itself is open, a click may close a stage's overlay, which reopens after a beat
- Dev tool only: lives under dev-tools/ui-catalog/, English chrome, semantic tokens, light only
-->
<template>
  <div
    ref="root"
    class="overlay-stage"
    :class="[`overlay-stage--${kind}`, { 'overlay-stage--tile': tile, 'overlay-stage--mount': opens === 'mount', 'overlay-stage--pinned': kind === 'menu' && opens === 'contextmenu' && !tile }]"
    :style="frameStyle"
    data-kd-stage
    :data-kd-stage-open="isOpen ? '' : undefined"
    @click.capture="onClickCapture"
    @keydown.capture="onKeydownCapture"
    @pointerdown.capture="userActed = true"
    @focusin="onFocusIn"
  >
    <UiCatalogSkeleton v-if="kind === 'window' && !tile" kind="page" :desktop="desktop" />
    <div v-if="kind === 'window' && !tile && hasPortal" class="absolute inset-0 bg-(--overlay-scrim)" aria-hidden="true" data-kd-stage-scrim />
    <UTheme :props="themeDefaults">
      <div v-if="active && !failure" :key="`${round}:${desktop}`" class="overlay-stage__cast" data-kd-stage-cast>
        <slot :bind="openBind" />
      </div>
    </UTheme>
    <div ref="portal" class="overlay-stage__portal" data-kd-stage-portal />
    <p v-if="failure" role="alert" class="relative z-2 p-4 text-sm text-error" data-kd-stage-error>Could not render this example: {{ failure }}</p>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onErrorCaptured, onMounted, provide, ref } from 'vue'
import { portalTargetInjectionKey } from '@nuxt/ui/runtime/composables/usePortal.js'
import { DESKTOP_OVERRIDE_KEY } from '~/composables/useIsDesktop'
import { unregisterToastLayer } from '~/composables/useToastLayer'
import type { CatalogOpens, CatalogStage } from '~/catalog/types'
import UiCatalogSkeleton from './Skeleton.vue'
import { activationTarget, installStageDismissGuard, recentTab } from './stageGuard'
import { STAGE_THEME } from './stageTheme'

defineOptions({ name: 'UiCatalogOverlayStage' })

const props = withDefaults(defineProps<{
  kind: CatalogStage
  /** The breakpoint the overlays below render at: desktop (modal, slideover) or phone (drawer). */
  desktop?: boolean
  opens?: CatalogOpens
  /** `contextmenu`: open from the ground's corner button instead of its first line. */
  at?: 'corner'
  /** The overview tile: the overlay alone, pinned top left, no ground, scrim or observers. */
  tile?: boolean
  /** Scroll the overlay's body to its end once it is open (#1165): the point of the example lies below the fold of a tall dialog. */
  scrollEnd?: boolean
}>(), { desktop: true, opens: 'open', at: undefined, tile: false, scrollEnd: false })

defineSlots<{
  default(props: { bind: Record<string, unknown> }): unknown
}>()

/** How long a closed example stays closed before it opens again (D3: "reopens after a beat"). */
const REOPEN_MS = 1000
/** Room around the ground and the menu inside a menu stage, and the menus' offset from their anchor. */
const PAD = 16
const OFFSET = 8

const root = ref<HTMLElement | null>(null)
const portal = ref<HTMLElement | null>(null)
/** The cast mounts after the portal target exists: before it, `usePortal` would fall back to <body>. */
const active = ref(false)
const round = ref(0)
const isOpen = ref(false)
const hasPortal = ref(false)
const menuHeight = ref(0)
/** A render error of the example: shown inside the stage, the example stays closed. */
const failure = ref('')
let userActed = false

onErrorCaptured((error) => {
  if (import.meta.dev) console.error('[ui catalog] a staged example failed to render', error)
  failure.value = error instanceof Error ? error.message : String(error)
  isOpen.value = false
  clearTimeout(reopenTimer)
  return false
})

provide(portalTargetInjectionKey, computed(() => portal.value ?? 'body'))
provide(DESKTOP_OVERRIDE_KEY, computed(() => props.desktop))

const themeDefaults = STAGE_THEME

const openBind = computed<Record<string, unknown>>(() => {
  // `update:open` false is the overlay's own wish to close (another tooltip opened, its trigger was pressed): the example stays open
  if (props.opens === 'open') return { 'open': true, 'onUpdate:open': () => {} }
  if (props.opens === 'mount') return { onClose: close }
  return {}
})

const frameStyle = computed(() => {
  if (props.tile) return undefined
  if (props.kind === 'window') return { height: `${props.desktop ? 520 : 760}px` }
  return menuHeight.value ? { minHeight: `${menuHeight.value}px` } : undefined
})

/** The overlay's own element: the content root Nuxt UI marks, portalled into the stage. */
const contentEl = () => portal.value?.querySelector<HTMLElement>('[data-slot="content"]') ?? null
const groundEl = () => root.value?.querySelector<HTMLElement>('[data-kd-stage-ground]') ?? null

// ── Close and reopen (D3) ─────────────────────────────────────────────────────────────────────────────────────────
let reopenTimer: ReturnType<typeof setTimeout> | undefined

function close() {
  if (!active.value) return
  active.value = false
  isOpen.value = false
  clearTimeout(reopenTimer)
  reopenTimer = setTimeout(open, REOPEN_MS)
}

function open() {
  round.value += 1
  userActed = false
  active.value = true
  // inline (a command palette) or open while mounted: open as soon as it renders
  if (props.opens === 'mount') isOpen.value = true
  if (props.opens === 'contextmenu') void nextTick(() => requestAnimationFrame(() => openContextMenu()))
}

function onClickCapture(event: MouseEvent) {
  if (props.tile || !root.value || !activationTarget(event.target, root.value)) return
  event.preventDefault()
  event.stopPropagation()
  close()
}

function onKeydownCapture(event: KeyboardEvent) {
  if (props.tile) return
  userActed = true
  if (event.key !== 'Escape') return
  // Escape here is this stage's alone: reka would hand it to the top layer, which may be another stage
  event.preventDefault()
  event.stopPropagation()
  close()
}

function onFocusIn(event: FocusEvent) {
  if (props.tile || userActed || recentTab()) return
  // An overlay focused itself (no pointer, key or Tab brought the focus here): give it back to the page. The event stops here:
  // reka listens to `focusin` on the document once per open layer and each of them scans the whole page for layers, so with
  // 60 stages open the one-page view spent a third of its load time on focus events nobody acts on (#1181)
  if (event.target instanceof HTMLElement) {
    event.stopPropagation()
    event.target.blur()
  }
}

// ── Context menus: the synthetic right-click at the ground ─────────────────────────────────────────────────────────
/** Distance from the ground's top to the point the menu opens at. */
let anchorDy = 0

function openContextMenu() {
  const ground = groundEl()
  const frame = root.value?.getBoundingClientRect()
  if (!ground || !frame) return
  const anchor = props.at === 'corner' ? ground.querySelector<HTMLElement>('[data-kd-stage-anchor]') ?? ground : ground
  const rect = anchor.getBoundingClientRect()
  // The same points TaskCardContextMenu uses: the corner button's bottom right, or the card's first line (its keyboard path)
  let x = props.at === 'corner' ? rect.right : rect.left + 24
  const y = props.at === 'corner' ? rect.bottom + 4 : rect.top + Math.min(rect.height, 48) / 2
  // The stage is the menu's boundary: a menu wider than the room right of the point opens further left
  const width = contentEl()?.getBoundingClientRect().width ?? 0
  if (width && !props.tile) x = Math.max(frame.left + OFFSET, Math.min(x, frame.right - OFFSET - width))
  anchorDy = y - ground.getBoundingClientRect().top
  // Pinned in stage coordinates (the stage is the menu's containing block): no window position, no scroll to follow
  root.value?.style.setProperty('--kd-stage-x', `${Math.round(x - frame.left)}px`)
  root.value?.style.setProperty('--kd-stage-y', `${Math.round(y - frame.top)}px`)
  ground.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y }))
}

// ── Observers: open state, the menu's height, the toaster ──────────────────────────────────────────────────────────
let mutations: MutationObserver | undefined
let sizes: ResizeObserver | undefined
let observed: HTMLElement | null = null

function measureMenu() {
  const content = contentEl()
  const ground = groundEl()
  if (!content || props.kind !== 'menu' || props.tile) return
  const contentHeight = content.getBoundingClientRect().height
  const groundHeight = ground?.getBoundingClientRect().height ?? 0
  // A mounted cast that renders inline (a card that opens its own list, #1164) has no ground: the menu reaches as far down as it stands
  if (props.opens === 'mount' && !ground && root.value) {
    const top = root.value.getBoundingClientRect().top
    const castBottom = (root.value.querySelector('[data-kd-stage-cast]')?.getBoundingClientRect().bottom ?? top) - top
    // A drawer stands on the stage's bottom (it would follow every new height): the cast, then the drawer under it
    menuHeight.value = Math.ceil(content.hasAttribute('data-vaul-drawer')
      ? castBottom + contentHeight
      : Math.max(castBottom, content.getBoundingClientRect().bottom - top + PAD))
    return
  }
  const extent = props.opens === 'contextmenu' ? Math.max(groundHeight, anchorDy + contentHeight) : groundHeight + OFFSET + contentHeight
  menuHeight.value = Math.ceil(extent + 2 * PAD + OFFSET)
}

/** A tall dialog shows its start; an example whose point is at its end (`scrollEnd`) scrolls the body there once its content has laid out (an image sizes late, so again after a beat). */
function scrollBodyToEnd() {
  const toEnd = () => {
    const body = contentEl()?.querySelector<HTMLElement>('[data-slot="body"]')
    if (body) body.scrollTop = body.scrollHeight
  }
  requestAnimationFrame(() => { toEnd(); setTimeout(toEnd, 300) })
}

function onMutation() {
  const content = contentEl()
  hasPortal.value = Boolean(portal.value?.firstElementChild)
  // The app's one toaster renders in the topmost open modal layer (#991): a stage is no layer of the app
  for (const layer of root.value?.querySelectorAll<HTMLElement>('[data-toast-layer]') ?? []) unregisterToastLayer(layer)
  if (content && active.value) {
    const firstSight = !isOpen.value
    isOpen.value = true
    if (firstSight && props.scrollEnd && !props.tile) scrollBodyToEnd()
    if (sizes && content !== observed) {
      if (observed) sizes.unobserve(observed)
      sizes.observe(content)
      observed = content
    }
    // the width of the menu is known now: keep it inside the stage
    if (firstSight && props.opens === 'contextmenu' && !props.tile) openContextMenu()
  } else if (!content && isOpen.value && active.value && props.opens !== 'mount') {
    // Closed by the component itself (an item that unmounts it, a swipe): reopen after a beat as well
    close()
  }
}

let releaseGuard: (() => void) | undefined

onMounted(() => {
  mutations = new MutationObserver(onMutation)
  if (root.value) mutations.observe(root.value, { childList: true, subtree: true })
  if (props.kind === 'menu' && !props.tile) sizes = new ResizeObserver(measureMenu)
  if (!props.tile) releaseGuard = installStageDismissGuard()
  open()
})

onBeforeUnmount(() => {
  clearTimeout(reopenTimer)
  mutations?.disconnect()
  sizes?.disconnect()
  releaseGuard?.()
})
</script>

<style>
/* Unscoped: the portalled overlay carries no scope attribute. Every rule is under .overlay-stage. */
.overlay-stage {
  position: relative;
  max-width: 100%;
  overflow: clip;
  contain: paint; /* a containing block: the overlays' `position: fixed` resolves against the stage, and nothing paints outside it */
  container-type: inline-size; /* a cast that is the page itself (a stand-in board, #1164) takes the stage's width (`cqi`) */
  isolation: isolate;
}
.overlay-stage--menu:not(.overlay-stage--tile) {
  border-radius: var(--radius-xl);
  background: var(--ui-bg-muted);
  box-shadow: inset 0 0 0 1px var(--ui-border);
}
.overlay-stage--window:not(.overlay-stage--tile) {
  border-radius: var(--radius-lg);
}
/* The window's edge is drawn above the overlay: a slideover or drawer reaches the edge, and white on the white sheet would hide it */
.overlay-stage--window:not(.overlay-stage--tile)::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 4;
  border-radius: inherit;
  box-shadow: inset 0 0 0 1px var(--ui-border-accented);
  pointer-events: none;
}
.overlay-stage__cast {
  position: relative;
  z-index: 2;
  padding: 1rem;
}
.overlay-stage__portal {
  position: absolute;
  inset: 0;
  z-index: 3;
  pointer-events: none;
}
.overlay-stage__portal > * {
  pointer-events: auto;
}
/* A dialog is `100vw - 2rem` wide up to its max-width; on the stage a centred one (not a drawer or slideover) takes the stage width instead, so it keeps its margin on a narrow stage */
.overlay-stage--window:not(.overlay-stage--tile) .overlay-stage__portal > [data-slot="content"][role="dialog"]:not([data-vaul-drawer], [data-side]) {
  width: calc(100% - 2rem) !important;
  /* ... and its height is the stage's too (#1165): the modal's own cap is the window's, so a tall dialog (the feedback review) would stand taller than the stage and lose its title and footer to the clip; capped, its body scrolls */
  max-height: calc(100% - 2rem) !important;
}
/* A context menu at its point, in stage coordinates (set by the stage when it opens the menu) */
.overlay-stage--pinned .overlay-stage__portal > [data-reka-popper-content-wrapper] {
  position: absolute !important;
  inset: 0 auto auto 0 !important;
  transform: translate(var(--kd-stage-x, 0), var(--kd-stage-y, 0)) !important;
}

/* The tile (D1 "3B"): the overlay alone at full scale, pinned top left and cropped by the tile; the ground stays as the anchor, unseen */
.overlay-stage--tile {
  position: absolute;
  inset: 0;
}
.overlay-stage--tile .overlay-stage__cast {
  visibility: hidden;
  padding: 0;
}
/* A mounted overlay that renders inline (the palette, the topic editor's panel on desktop) is itself the cast: shown, pinned like the rest */
.overlay-stage--tile.overlay-stage--mount .overlay-stage__cast {
  position: absolute;
  inset: 0.75rem auto auto 0.75rem;
  visibility: visible;
}
.overlay-stage--tile .overlay-stage__portal > [data-slot="content"] {
  position: absolute !important;
  inset: 0.75rem auto auto 0.75rem !important;
  height: auto !important;
  max-height: none !important;
  margin: 0 !important;
  transform: none !important;
  translate: none !important;
  animation: none !important;
}
.overlay-stage--tile .overlay-stage__portal > [data-reka-popper-content-wrapper] {
  position: absolute !important;
  inset: 0 auto auto 0 !important;
  transform: translate(0.75rem, 0.75rem) !important;
}
</style>
