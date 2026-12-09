<!--
@component BoardFocusBar
@kind compound
@category layout
@description What the board says while a filter of the view is on (#161, #1131): one pill "Gefiltert nach <names>, n ausgeblendet" with its ✕, which removes every filter of the place. Nothing at rest.
@usage `<BoardFocusBar />` once in Board.vue, before the columns (desktop), and `<BoardFocusBar phone />` at the head of the active page of the phone board (#608); it reads `useBoardView`. The filters are picked in the view panel (BoardViewPanel).
@avoid Not a filter toolbar and not where filters are picked: the pill is a status, its ✕ is the only control.
@responsibility
- Desktop: a centred row at the top of the board in the flow; its height grows 0 → full over `--duration-slow` with the board's glide of the same filter change and shrinks over `--duration-base` (rule 82: the columns move with it, no one-frame jump; reduced motion: instant; it mounts open and the growth is scripted, so the glide reads the final layout, #1131)
- Phone (#608, rule 85: only the app bar is fixed over a list): the bar is the first item of the active page's scroll container (`phone`), so it scrolls away with the list; nothing floats over the cards. Every page carries a bar (only the `active` one is exposed, the rest are inert and aria-hidden), so a page change mounts nothing mid-slide and the lists never jump; a bar opening on a scrolled page scrolls the list back to the top
- Names: the picked topics, then the picked priority levels, joined as a list of the locale (Intl.ListFormat: "Angebote, Hoch und Niedrig")
- The pill is a polite status region, so the hidden number is read out when it changes; ✕ is named "Filter entfernen"
- Task text (the topic names) is private: `data-private`
-->
<template>
  <div
    v-if="mounted"
    :id="active ? 'board-focus-bar' : undefined"
    ref="rootEl"
    class="board-focus-bar"
    :class="{ 'is-open': grown, 'is-phone': phone }"
    :data-testid="active ? 'focus-bar' : undefined"
    :inert="active ? undefined : true"
    :aria-hidden="active ? undefined : 'true'"
  ><div class="board-focus-bar__inner"><div class="board-focus-bar__body">
    <div class="board-focus-bar__pill" :data-testid="active ? 'focus-pill' : undefined">
      <p class="board-focus-bar__text" role="status" aria-live="polite" :data-testid="active ? 'focus-pill-text' : undefined">
        <i18n-t keypath="board.view.pill" scope="global">
          <template #names><span class="board-focus-bar__topic" data-private>{{ shownNames }}</span></template>
          <template #n>{{ shownHidden }}</template>
        </i18n-t>
      </p>
      <UTooltip :text="t('board.view.clearFilters')" :disabled="isPhone">
        <UButton
          icon="i-ph-x-bold"
          color="neutral"
          variant="ghost"
          class="board-focus-bar__end"
          data-round="sm"
          data-fill="none"
          :aria-label="t('board.view.clearFilters')"
          :data-testid="active ? 'focus-end' : undefined"
          @click="clearFilters"
        />
      </UTooltip>
    </div>
  </div></div></div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import { useIsPhone } from '~/composables/useIsDesktop'
import { useBoardView } from '~/composables/useBoardView'
import { getPriorityLabel } from '~/utils/taskStatusMappings'
import { MOTION } from '~/lib/motionTokens'

defineOptions({ name: 'BoardFocusBar' })

/** `--duration-base` (DESIGN.md "Motion") */
const BAR_MS = MOTION.baseMs

/**
 * Phone: rendered inside the page's scroll container, in the flow (#608). Every page carries a bar so a page change mounts
 * nothing mid-slide (rule 82); only the `active` page's is exposed (ids, test ids, a11y tree), the others are inert and hidden.
 */
const props = withDefaults(defineProps<{ phone?: boolean, active?: boolean }>(), { active: true })
const rootEl = ref<HTMLElement | null>(null)

const { t, locale } = useI18n()
const isPhone = useIsPhone()
const { filter, filterCount, hiddenCount, clearFilters } = useBoardView()

const showsPill = computed(() => filterCount.value > 0)
/** The picked topics, then the picked levels high to low, as one list of the locale */
const names = computed(() => {
  const levels = [...filter.value.priorities].sort((a, b) => b - a).map(level => getPriorityLabel(level))
  return new Intl.ListFormat(locale.value, { type: 'conjunction' }).format([...filter.value.topics, ...levels])
})

/**
 * The height grows in the flow (#608): `mounted` is the element, `grown` its open state. Opening mounts it open, so the
 * board's glide of the same filter change (useBoardGlide) reads the columns' final heights with the bar's room taken, and
 * then plays the growth as a scripted animation from 0 before the first frame is drawn (#1131: a bar that mounted closed
 * made the glide hold the lists at heights without its room, so the board stood 52 px past the window and snapped back
 * when the glide ended; it grows over the glide's 300 ms). Closing shrinks it (the CSS transition) and unmounts after it; opening again while it shrinks
 * turns the transition back. A bar that is open when it mounts (the phone's page changed) starts grown, so nothing
 * animates. Reduced motion: no growth, and closing unmounts at once.
 */
const wanted = computed(() => showsPill.value)
/** What the bar shows, kept while it shrinks away: its content must not vanish before the height has gone (#608) */
const shownNames = ref(names.value)
const shownHidden = ref(hiddenCount.value)
watchEffect(() => {
  if (!wanted.value) return
  shownNames.value = names.value
  shownHidden.value = hiddenCount.value
})
const mounted = ref(wanted.value)
const grown = ref(wanted.value)
let hideTimer: ReturnType<typeof setTimeout> | undefined
watch(wanted, async (open) => {
  clearTimeout(hideTimer)
  if (open) {
    const arriving = !mounted.value
    mounted.value = true
    grown.value = true
    await nextTick()
    if (arriving) growIn()
    revealOnPhone()
    return
  }
  grown.value = false
  const still = import.meta.client && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  hideTimer = setTimeout(() => { mounted.value = false }, still ? 0 : BAR_MS)
})
/** The arriving bar's height from 0 to full over the board glide's `--duration-slow`: the filter change that brings it re-lays the columns over the same time, so the room it takes and the room the lists give back match in every frame */
function growIn() {
  const el = rootEl.value
  if (!import.meta.client || !el || typeof el.animate !== 'function') return
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  el.animate({ gridTemplateRows: ['0fr', '1fr'] }, { duration: MOTION.slowMs, easing: MOTION.standard })
}
/** Phone: a bar that opens above the fold of a scrolled page is brought into view, else the tap seems to do nothing (#608) */
function revealOnPhone() {
  if (!props.phone || !props.active || !import.meta.client) return
  let node = rootEl.value?.parentElement ?? null
  while (node && node !== document.body) {
    const oy = getComputedStyle(node).overflowY
    if ((oy === 'auto' || oy === 'scroll') && node.scrollTop > 0) {
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      node.scrollTo({ top: 0, behavior: still ? 'auto' : 'smooth' })
      return
    }
    node = node.parentElement
  }
}
onBeforeUnmount(() => clearTimeout(hideTimer))
</script>

<style scoped>
/* The bar grows in the flow (#608): 0fr -> 1fr over the neighbours' 200 ms, so the columns move with it */
.board-focus-bar {
  display: grid;
  grid-template-rows: 0fr;
  min-width: 0;
  transition: grid-template-rows var(--duration-base) var(--ease-standard);
}

.board-focus-bar.is-open {
  grid-template-rows: 1fr;
}

.board-focus-bar__inner {
  min-height: 0;
  min-width: 0;
  overflow: hidden;
}

/* The bar's own space (0.5rem above, 0.25rem below) sits inside the clipped box, so it grows and shrinks with the height */
.board-focus-bar__body {
  display: flex;
  justify-content: center;
  padding: 0.5rem 1rem 0.25rem;
}


/* The pill: the answer chip's primary wash, so it reads as the state of the control that made it */
.board-focus-bar__pill {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  max-width: 100%;
  height: var(--field-h);
    margin-block: 0.125rem;
  padding: 0 0.25rem 0 0.75rem;
  border-radius: 9999px;
  background: var(--primary-wash);
  color: var(--ui-primary);
  font-size: var(--text-sm);
  line-height: var(--lh-snug);
}

.board-focus-bar__text {
  min-width: 0;
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.board-focus-bar__topic {
  font-weight: 500;
}

/* The round look is the button theme's `data-round="sm"` with `data-fill="none"` (#602) */

/* Phone (#608): the first item of the page's list, in the flow like the cards (the page's own gutter is the inset) */
.board-focus-bar.is-phone .board-focus-bar__body {
  padding-inline: 0.75rem;
}
</style>
