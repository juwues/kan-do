<!--
@component MorePanel
@kind block
@category navigation
@description Content of the Mehr popover behind the app bar's ⋯: the board controls and the pages that are not places.
@usage
- `<MorePanel :open="open" @close="open = false" @day-close="openDayClose" @commands="openCommands" @feedback="openFeedback" />`
- Rendered inside the `UPopover` of `AppNav`; reads stores and composables
- Prop `open` freezes the route-dependent rows while the popover fades out
@avoid
- Only the popover behind `AppNav`'s ⋯
- Not for the places (Heute, Statistik): they are the pill's segments, so no rows for them on any route
@responsibility
- Groups, set apart by hairlines (#431): "Auf dieser Seite" (Tag abschließen; "Karten stapeln" moved to the view panel, #1131) -> "Seiten" (Papierkorb (n), Einstellungen, App-Update, each with a trailing arrow; then "Feedback senden", no arrow: it opens a dialog, #759) -> Befehle (desktop, a group of its own, no heading: the row names itself, #748) -> sync footer. One heading level, no heading inside a group (DESIGN.md Behaviour, "One heading level in a menu"); each heading names its `section`
- "Auf dieser Seite" exists only while the board is the current place; its "Tag abschließen" is disabled while the new-day recap is open (the two never stand together, #480); "Seiten" and the sync footer on every page
- The page the pill shows as its third segment (#583: Einstellungen on /settings*, Papierkorb on /trash*) is not listed here; the row returns when the page leaves the pill. App-Update stays on /settings/updates (a different page). The panel closes on every route change, so a row never appears or disappears while it is open, and the rows are frozen (`open` false) while it fades out, so it keeps its shape (#595)
- App-Update only in the desktop app (`isTauri()`, absent in the web and the Mac App Store build, never disabled)
- Sync footer: absent while no source is connected (#763: a local-only board has nothing to sync); a failing source shows its worst problem (title, hint, "Verbindung reparieren") above "Jetzt synchronisieren" + last sync; silent while every source is healthy
- While a sync runs (manual or background) the row's second line reads "Wird synchronisiert…" (spinner from the button's `loading`), so the accessible name carries the state, and a sibling `role="status"` announces it (#647)
- Desktop only, on every page with the bar (#224): "Befehle" with the palette shortcut hint opens the command palette (no hint in the Android app, which has no keyboard; U7 of kd#17: the hint was tooltip-only; the palette has no phone entry), always the last row before the sync footer (#748). AppNav closes the panel and returns focus to ⋯ first, like `dayClose`
- Keyboard: ↑/↓ move focus to the previous/next enabled control (clamped, no wrap), Home/End to the first/last; Tab order and roles stay (a popover, not role=menu)
- "Feedback senden" (#759, every width, every page): emits `feedback`; AppNav closes the panel, returns focus to ⋯, goes to the board if needed (the dialog is mounted by the board page), then opens the dialog
- Emits `close` when a navigation row is chosen and `dayClose` for "Tag abschließen": AppNav closes the panel and returns focus to ⋯ first, then opens the dialog
- Sync status (moved from DESIGN.md, kd#176): a source that cannot sync puts a status dot on ⋯ (orange for every failing state, #595; the 700 step, and ⋯'s accessible name says "Verbindungsproblem"), and this panel names the worst problem above the resync row with the fix; never a dialog on its own. A healthy sync is silent: no dot, no extra line
-->
<template>
  <div ref="panelEl" class="more-panel w-72 max-w-full p-2" data-testid="more-panel" @keydown="onKeydown">
    <template v-if="onBoard">
      <section :aria-labelledby="pageHeadingId">
        <SectionHeader :id="pageHeadingId" tag="h2" size="label" class="px-2 pt-2">{{ t('nav.groupPage') }}</SectionHeader>
        <UButton
          icon="i-lucide-sunrise"
          color="neutral"
          variant="ghost"
          block
          class="justify-start"
          data-testid="more-day-close"
          :disabled="recapShown"
          @click="emit('dayClose')"
        >
          {{ t('nav.dayClose') }}
        </UButton>
      </section>
      <USeparator class="my-1" />
    </template>

    <section :aria-labelledby="placesHeadingId">
      <SectionHeader :id="placesHeadingId" tag="h2" size="label" class="px-2 pt-2">{{ t('nav.groupPlaces') }}</SectionHeader>
      <UButton
        v-if="thirdItem?.to !== '/trash'"
        to="/trash"
        :icon="ICONS.delete"
        color="neutral"
        variant="ghost"
        block
        class="justify-start"
        data-testid="more-trash"
        @click="emit('close')"
      >
        <span class="flex w-full items-center justify-between gap-2">
          <span>{{ trashCount > 0 ? t('nav.trashCount', { n: trashCount }) : t('nav.trash') }}</span>
          <UIcon :name="ICONS.goOn" class="size-4 text-muted" aria-hidden="true" />
        </span>
      </UButton>
      <UButton
        v-if="!thirdItem?.to.startsWith('/settings')"
        to="/settings"
        icon="i-lucide-settings"
        color="neutral"
        variant="ghost"
        block
        class="justify-start"
        data-testid="more-settings"
        @click="emit('close')"
      >
        <span class="flex w-full items-center justify-between gap-2">
          <span>{{ t('nav.settings') }}</span>
          <UIcon :name="ICONS.goOn" class="size-4 text-muted" aria-hidden="true" />
        </span>
      </UButton>
      <UButton
        v-if="isDesktopApp"
        to="/settings/updates"
        icon="i-lucide-circle-arrow-up"
        color="neutral"
        variant="ghost"
        block
        class="justify-start"
        data-testid="more-update"
        @click="emit('close')"
      >
        <span class="flex w-full items-center justify-between gap-2">
          <span>{{ t('nav.appUpdate') }}</span>
          <UIcon :name="ICONS.goOn" class="size-4 text-muted" aria-hidden="true" />
        </span>
      </UButton>
      <UButton
        icon="i-lucide-message-square-text"
        color="neutral"
        variant="ghost"
        block
        class="justify-start"
        data-testid="more-feedback"
        @click="emit('feedback')"
      >
        {{ t('nav.feedback') }}
      </UButton>
    </section>

    <template v-if="!isPhone">
      <USeparator class="my-1" />
      <UButton
        icon="i-lucide-command"
        color="neutral"
        variant="ghost"
        block
        class="justify-start"
        :aria-keyshortcuts="isAndroid ? undefined : 'Control+K Meta+K'"
        data-testid="more-commands"
        @click="emit('commands')"
      >
        <span class="flex w-full items-center justify-between gap-2">
          <span>{{ t('nav.commands') }}</span>
          <span v-if="!isAndroid" class="inline-flex items-center gap-0.5" aria-hidden="true"><UKbd value="meta" /><UKbd value="k" /></span>
        </span>
      </UButton>
    </template>

    <!-- #763: with no source connected there is nothing to sync (the web app holds local tasks only): no footer -->
    <template v-if="hasSource">
      <USeparator class="my-1" />
      <div class="space-y-2">
        <div v-if="worstProblem" class="space-y-2 p-2" :data-testid="`sync-problem-${worstProblem.source}`">
          <p class="flex items-start gap-2 text-sm font-medium text-highlighted">
            <UIcon :name="PROBLEM_ICONS[worstProblem.status]" class="mt-0.5 size-4 shrink-0" :class="problemTone" aria-hidden="true" />
            <span>{{ problemTitle(worstProblem) }}</span>
          </p>
          <p class="text-body text-muted">{{ problemHint(worstProblem) }}</p>
          <UButton
            v-if="repairRouteOf(worstProblem.source)"
            :to="repairRouteOf(worstProblem.source)!"
            icon="i-lucide-wrench"
            color="neutral"
            variant="soft"
            block
            :data-testid="`sync-repair-${worstProblem.source}`"
            @click="emit('close')"
          >
            {{ t('board.sync.repair', { source: sourceCompound(integrationLabel(worstProblem.source), locale) }) }}
          </UButton>
        </div>
        <UButton
          icon="i-lucide-rotate-cw"
          color="neutral"
          variant="ghost"
          block
          class="justify-start md:h-auto md:min-h-9"
          :loading="isLoading"
          :disabled="isLoading"
          :aria-busy="isLoading"
          data-testid="more-sync"
          @click="resync"
        >
          <span class="flex flex-col items-start text-left">
            <span>{{ t('nav.syncNow') }}</span>
            <span class="text-xs font-normal text-muted">{{ isLoading ? t('nav.syncing') : lastSyncText }}</span>
          </span>
        </UButton>
      </div>
      <!-- A button's children are presentational, so the start of a sync is announced from a live region; it sits outside the footer's space-y stack, else the button is no longer :last-child and gains an 8px bottom margin (#647) -->
      <p role="status" class="sr-only" data-testid="more-sync-status"><template v-if="isLoading">{{ t('nav.syncing') }}</template></p>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ICONS } from '~/lib/icons'
import { computed, ref, useId, watchEffect } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import SectionHeader from '~/components/ui/SectionHeader.vue'
import { useAppNav } from '~/composables/useAppNav'
import { useManualSync } from '~/composables/useManualSync'
import { useTrash } from '~/composables/useTrash'
import { useBoardStore } from '~/store/board'
import { useIntegrationHealthStore } from '~/store/integrationHealth'
import { integrationLabel, repairRouteOf } from '~/lib/taskSources'
import type { SourceProblem } from '~/lib/integrationHealth'
import { isTauri } from '~/utils/isTauri'
import { isAppStoreApp } from '~/utils/appStore'
import { isAndroidApp, isMobileApp } from '~/utils/mobileApp'
import { BREAKPOINT_QUERIES } from '~/lib/breakpoints';
import { sourceCompound } from '~/utils/sourceCompound'

defineOptions({ name: 'MorePanel' })

const emit = defineEmits<{
  /** A navigation row was chosen: the panel closes */
  close: []
  /** "Tag abschließen" was chosen: the host closes the panel, returns focus to ⋯, then opens the dialog */
  dayClose: []
  /** "Feedback senden" was chosen: the host closes the panel, returns focus to ⋯, goes to the board if needed, then opens the dialog */
  feedback: []
  /** "Befehle" was chosen: the host closes the panel, returns focus to ⋯, then opens the command palette */
  commands: []
}>()

const { t, locale } = useI18n()
const pageHeadingId = useId()
const placesHeadingId = useId()
const props = defineProps<{
  /** Whether the popover is open; while it fades out the route-dependent rows stay as they were (#595) */
  open: boolean
}>()
const nav = useAppNav()
// The panel closes on a route change, so the rows that depend on the route are frozen while it leaves: the
// panel keeps its shape for the fade instead of shrinking and moving (#595). The route and `open` change in the
// same tick, so the snapshot is taken after render (`post`), when `open` is already false.
const frozen = ref({ onBoard: nav.onBoard.value, thirdItem: nav.thirdItem.value, recapShown: nav.recapShown.value })
watchEffect(() => {
  const live = { onBoard: nav.onBoard.value, thirdItem: nav.thirdItem.value, recapShown: nav.recapShown.value }
  if (props.open) frozen.value = live
}, { flush: 'post' })
const onBoard = computed(() => (props.open ? nav.onBoard.value : frozen.value.onBoard))
const thirdItem = computed(() => (props.open ? nav.thirdItem.value : frozen.value.thirdItem))
const recapShown = computed(() => (props.open ? nav.recapShown.value : frozen.value.recapShown))
const boardStore = useBoardStore()
const health = useIntegrationHealthStore()
const { resync, lastSyncText, isLoading } = useManualSync()
const { count: trashCount } = useTrash()

/** No ⌘K hint in the Android app (the Boox has no keyboard); an iPad keeps it, a hardware keyboard reaches the palette */
const isAndroid = isAndroidApp()
/** App-Update exists only in the desktop app (same predicate as middleware/desktop-only.ts); the Android, iOS and Mac App Store builds have no updater */
const isDesktopApp = isTauri() && !isMobileApp() && !isAppStoreApp()

/** Phone layout has no keyboard: the palette row is desktop only (same query as AppNav) */
const isPhone = useMediaQuery(BREAKPOINT_QUERIES.phone)

const panelEl = ref<HTMLElement | null>(null)
const CONTROLS = 'button:not([disabled]), a[href]'

/** ↑/↓/Home/End move focus through the panel's enabled controls in DOM order (clamped, no wrap) */
function onKeydown(event: KeyboardEvent) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
  if (event.target instanceof HTMLElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName)) return
  const controls = Array.from(panelEl.value?.querySelectorAll<HTMLElement>(CONTROLS) ?? [])
  if (controls.length === 0) return
  const at = controls.indexOf(document.activeElement as HTMLElement)
  const last = controls.length - 1
  const next = event.key === 'Home' ? 0
    : event.key === 'End' ? last
      : event.key === 'ArrowDown' ? Math.min(at + 1, last) : Math.max(at - 1, 0)
  event.preventDefault()
  controls[next]?.focus()
}

/** Sync footer (#763): only while at least one source can sync */
const hasSource = computed(() => boardStore.connectedIntegrations.length > 0)

// Connected integrations that cannot sync, worst first (#319); the footer names the first one
const worstProblem = computed(() => health.problemsOf(boardStore.connectedIntegrations)[0] ?? null)

const PROBLEM_ICONS = { broken: 'i-lucide-circle-alert', offline: 'i-lucide-wifi-off', degraded: 'i-lucide-triangle-alert' } as const

// One colour for every failing state, as on the ⋯ dot (#595); the 500 step is below 3:1 (WCAG 1.4.11): the icon takes the 700 step
const problemTone = 'text-warning-700'

const problemTitle = (problem: SourceProblem) => {
  const named = { source: integrationLabel(problem.source) }
  if (problem.status === 'offline') return t('board.sync.sourceOffline', named)
  return problem.status === 'broken' ? t('board.sync.sourceBroken', named) : t('board.sync.sourceDegraded', named)
}

const problemHint = (problem: SourceProblem) => {
  const named = { source: integrationLabel(problem.source) }
  if (problem.status === 'offline') return t('board.sync.offlineHint', named)
  return problem.status === 'broken' ? t('board.sync.brokenHint', named) : t('board.sync.degradedHint', named)
}
</script>
