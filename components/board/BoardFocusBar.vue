<!--
@component BoardFocusBar
@kind compound
@category layout
@description What the board says while a filter of the view is on (#161, #1131): one pill per filtered property ("Thema: Baustelle oder Büro", "Priorität: Hoch"), each an xs pill (24 px, 12 px text, #1131 round 3) with its own ✕ that removes that property's filter, then "n ausgeblendet". Nothing at rest.
@usage `<BoardFocusBar />` once in Board.vue, before the columns (desktop), and `<BoardFocusBar phone />` at the head of the active page of the phone board (#608); it reads `useBoardView`. The filters are picked in the view panel (BoardViewPanel).
@avoid Not a filter toolbar and not where filters are picked: the pills are a status, their ✕ the only controls.
@responsibility
- Desktop: a centred row at the top of the board in the flow; its height grows 0 → full over `--duration-slow` with the board's glide of the same filter change and shrinks over `--duration-base` (rule 82: the columns move with it, no one-frame jump; reduced motion: instant; it mounts open and the growth is scripted, so the glide reads the final layout, #1131)
- Phone (#608, rule 85: only the app bar is fixed over a list): the bar is the first item of the active page's scroll container (`phone`), so it scrolls away with the list; nothing floats over the cards. Every page carries a bar (only the `active` one is exposed, the rest are inert and aria-hidden), so a page change mounts nothing mid-slide and the lists never jump; a bar opening on a scrolled page scrolls the list back to the top
- One pill per property (#1131 round 2, the user's "one pill per property like Linear, in the current design"): Thema first, then Priorität; the values are a disjunction list of the locale (Intl.ListFormat: "Baustelle oder Büro"), since a card shows with any of them. Each ✕ is named for its property ("Filter „Thema“ entfernen") and clears only it; the last one closes the bar
- Size xs, one step below the field-height chips so the status sits back in the hierarchy (user, sprint test round 3): 24 px high, the 12 px label text, the ✕ a 20 px round `data-round="xs"` button (app.config.ts) with an invisible 44 px hit area, so it stays a usable target at every width
- Pills wrap onto a second line in a narrow column; "n ausgeblendet" follows them as quiet text and is a polite status region, so the number is read out when it changes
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
  ><div class="board-focus-bar__inner"><div class="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 pt-2 pb-1.5" :class="phone ? 'px-3' : 'px-4'">
    <div
      v-for="pill in shownPills"
      :key="pill.property"
      class="board-focus-bar__pill"
      :data-testid="active ? `focus-pill-${pill.property}` : undefined"
    >
      <p class="board-focus-bar__text" :data-testid="active ? `focus-pill-text-${pill.property}` : undefined">
        <i18n-t :keypath="pill.keypath" scope="global">
          <template #values><span class="board-focus-bar__topic" :data-private="pill.property === 'topic' ? '' : undefined">{{ pill.values }}</span></template>
        </i18n-t>
      </p>
      <UTooltip :text="t(pill.clearKey)" :disabled="isPhone">
        <UButton
          icon="i-ph-x-bold"
          color="neutral"
          variant="ghost"
          class="board-focus-bar__end"
          data-round="xs"
          data-fill="none"
          :aria-label="t(pill.clearKey)"
          :data-testid="active ? `focus-end-${pill.property}` : undefined"
          @click="pill.clear"
        />
      </UTooltip>
    </div>
    <p class="m-0 text-sm whitespace-nowrap text-muted" role="status" aria-live="polite" :data-testid="active ? 'focus-hidden' : undefined">
      {{ t('board.view.hidden', { n: shownHidden }) }}
    </p>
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
const { filter, filterCount, hiddenCount, clearTopics, clearPriorities } = useBoardView()

const showsPill = computed(() => filterCount.value > 0)

interface FilterPill {
  property: 'topic' | 'priority'
  keypath: string
  clearKey: string
  /** The picked values as one "or" list of the locale ("Baustelle oder Büro"): a card shows with any of them */
  values: string
  clear: () => void
}

/** One pill per filtered property (#1131 round 2): Thema, then Priorität (levels high to low), each with its own ✕ */
const pills = computed<FilterPill[]>(() => {
  const list = (values: string[]) => new Intl.ListFormat(locale.value, { type: 'disjunction' }).format(values)
  const out: FilterPill[] = []
  if (filter.value.topics.length > 0) {
    out.push({ property: 'topic', keypath: 'board.view.pillTopic', clearKey: 'board.view.clearTopic', values: list(filter.value.topics), clear: clearTopics })
  }
  if (filter.value.priorities.length > 0) {
    const levels = [...filter.value.priorities].sort((a, b) => b - a).map(level => getPriorityLabel(level))
    out.push({ property: 'priority', keypath: 'board.view.pillPriority', clearKey: 'board.view.clearPriority', values: list(levels), clear: clearPriorities })
  }
  return out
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
const shownPills = ref(pills.value)
const shownHidden = ref(hiddenCount.value)
watchEffect(() => {
  if (!wanted.value) return
  shownPills.value = pills.value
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

/* The pill, size xs (24 px, 12 px text; the doc block): the answer chip's primary wash, the state of the control that made it */
.board-focus-bar__pill {
  display: inline-flex;
  align-items: center;
  gap: 0.125rem;
  max-width: 100%;
  height: 1.5rem;
  margin-block: 0.25rem;
  padding: 0 0.125rem 0 0.5rem;
  border-radius: 9999px;
  background: var(--primary-wash);
  color: var(--ui-primary);
  font-size: var(--text-xs);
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

/* The round look is the button theme's `data-round="xs"` (20 px, 44 px hit area) with `data-fill="none"` (#602) */

</style>
