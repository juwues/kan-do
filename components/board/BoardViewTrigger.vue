<!--
@component BoardViewTrigger
@kind primitive
@category navigation
@description The one entry to every view option of the board (#1131, in place of the topic funnel of #161): a round, muted sliders icon beside the ⋯ pill of the app bar that opens the view panel (BoardViewPanel); a dot while the place shows anything but the plain view (a filter, stacking or lanes on)
@usage Rendered by AppNav next to the ⋯ pill, on the board route only: `<BoardViewTrigger />`. It owns no state: `useBoardView` does.
@avoid Not the Mehr panel's ⋯ (pages and the day's actions); not a filter chip on the board (BoardFocusBar's pill says a filter is on).
@responsibility
- A popover like the Mehr panel: under the icon on desktop, aligned to its end so the columns it changes stay in view; opening upward above the bottom bar on a phone
- The tooltip opens on hover and keyboard focus only, not when a pointer close hands focus back
- The resting look is the button theme's `data-round="bar"`, `data-fill="quiet"`, `square` (#602: round, never an oval); hover and the open state take the quiet fill
- The dot (UChip, primary) shows whenever the place is not the plain view; the accessible name says it too ("Ansicht, angepasst"), and is the tooltip
- Each open starts on the panel's main level (the topic sub page is a step inside it)
-->
<template>
  <UPopover
    v-model:open="open"
    :content="{ side: isPhone ? 'top' : 'bottom', align: 'end', sideOffset: 8, collisionPadding: 8 }"
  >
    <UTooltip :text="label" :disabled="isPhone || open" ignore-non-keyboard-focus>
      <UButton
        color="neutral"
        variant="ghost"
        square
        class="board-view-trigger"
        data-round="bar"
        data-fill="quiet"
        :class="{ 'is-open': open }"
        :aria-label="label"
        data-testid="view-trigger"
      >
        <UChip :show="changed" color="primary" size="md" inset>
          <UIcon name="i-ph-sliders-horizontal" class="size-5" aria-hidden="true" />
        </UChip>
      </UButton>
    </UTooltip>
    <template #content>
      <BoardViewPanel />
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useIsPhone } from '~/composables/useIsDesktop'
import { useBoardView } from '~/composables/useBoardView'
import BoardViewPanel from '~/components/board/BoardViewPanel.vue'

defineOptions({ name: 'BoardViewTrigger' })

const { t } = useI18n()
const isPhone = useIsPhone()
const { changed } = useBoardView()
const open = ref(false)
const label = computed(() => t(changed.value ? 'board.view.triggerChanged' : 'board.view.trigger'))
</script>

<style scoped>
.board-view-trigger:hover,
.board-view-trigger.is-open {
  color: var(--ui-text-highlighted);
  background: var(--fill-on-canvas);
}
</style>
