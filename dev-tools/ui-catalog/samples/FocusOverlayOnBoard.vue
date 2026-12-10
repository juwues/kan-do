<!--
@component UiCatalogFocusOverlayOnBoard
@description The `/ui` stand-in of FocusOverlay (#1164): the real overlay over a small board of the sample's own demo tasks in board order (Offen, Jetzt, Wartet), the Jetzt card lit in its pool and the other columns under the veil, as Board.vue renders it while a task sits in Jetzt.
@usage The entry `catalog/display/FocusOverlay.catalog.ts` names it (`sample: 'FocusOverlayOnBoard'`, host `board`, window stage); the examples pass the overlay's props (`on`, `touch`, `swallowTap`, `leaving`)
@responsibility
- Render FocusOverlay as the first child of the board frame, the frame it measures its card in (its parent), so the pool stands at this sample's Jetzt card and not at another sample's
- The Jetzt column sits above the overlay and its card lifts while the overlay is on, as on the board (`board-focus-overlay.css`: the lit column above `--z-focus-overlay`, `--shadow-task-lifted` on the card); the Offen column lies under the veil
- Cards are the real TaskCard of the sample's demo board (`host: 'board'`): the first Jetzt task, the first two Offen tasks, the first Wartet task; nothing on them acts (the stage's activation guard)
- The board lies on the page colour over the stage's skeleton page (it is the page here) and fills the stage's height; columns wrap to the stage's width, so the 390 px choice shows them stacked (Jetzt then in the second row)
- Dev tool only: lives under dev-tools/ui-catalog/samples/, English chrome, semantic tokens, light only
-->
<template>
  <div class="focus-sample" :data-focus-lit="on ? '' : undefined" data-kd-focus-board>
    <FocusOverlay :on="on" :leaving="leaving" :touch="touch" :swallow-tap="swallowTap" />
    <section class="focus-sample__column">
      <h3 class="focus-sample__title">{{ t('board.columns.open') }}</h3>
      <TaskCard v-for="task in offen" :key="task.id" :task="task" />
    </section>
    <section id="column-progress" class="focus-sample__column focus-sample__column--lit">
      <h3 class="focus-sample__title">{{ t('board.columns.progress') }}</h3>
      <TaskCard v-if="jetzt" :task="jetzt" />
    </section>
    <section class="focus-sample__column">
      <h3 class="focus-sample__title">{{ t('board.columns.waiting') }}</h3>
      <TaskCard v-for="task in wartet" :key="task.id" :task="task" />
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import FocusOverlay from '~/components/board/FocusOverlay.vue'
import TaskCard from '~/components/task/TaskCard.vue'
import { useTasksStore } from '~/store/tasks'

defineOptions({ name: 'UiCatalogFocusOverlayOnBoard', inheritAttrs: false })

withDefaults(defineProps<{
  on?: boolean
  leaving?: boolean
  touch?: boolean
  swallowTap?: boolean
}>(), { on: true, leaving: false, touch: false, swallowTap: false })

const { t } = useI18n()
const tasks = useTasksStore()
const jetzt = computed(() => tasks.tasksProgress[0] ?? null)
const offen = computed(() => tasks.tasksOpen.slice(0, 2))
const wartet = computed(() => tasks.tasksWaiting.slice(0, 1))
</script>

<style scoped>
.focus-sample {
  position: relative;
  display: flex;
  flex-wrap: wrap;
  align-content: flex-start;
  gap: 1rem;
  /* The stage's window (520 px, its width) less the cast's padding: the board is the page here, over the skeleton page;
     wider than the board host's column frame, which it overflows on purpose */
  width: calc(100cqi - 2rem);
  min-height: 30.5rem;
  padding: 0.75rem;
  border-radius: var(--radius-md);
  background: var(--ui-bg);
}
.focus-sample__column {
  position: relative;
  display: flex;
  flex: 1 1 14rem;
  flex-direction: column;
  gap: 0.5rem;
  min-width: 0;
}
/* The lit column stands above the overlay, as `.board[data-focus] #column-progress` does on the board */
.focus-sample__column--lit {
  z-index: var(--z-focus-column);
}
.focus-sample__title {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--ui-text-toned);
}
.focus-sample[data-focus-lit] :deep(#column-progress .task[data-current]) {
  box-shadow: var(--shadow-task-lifted);
}
</style>
