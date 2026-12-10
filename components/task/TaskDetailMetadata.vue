<!--
@component TaskDetailMetadata
@kind component
@category display
@description The footer line of the task detail: where the task lives (source icon and name) and when it was created, the planned-days line with its dots (#1130) and the ad-hoc badge for ad-hoc work (#886)
@usage <TaskDetailMetadata :source="'Notion'" icon="i-kdsource-notion" created-at="25.11.2026" /> as the last line of TaskDetailContent, on the sheet and in the drawer
@avoid Only the task detail's footer line. Not a place for controls or actions (those are rows of the grid or entries of TaskSheetMenu), and never an expandable block (#846).
@responsibility
- One quiet line (`text-xs text-muted`) that is always there (#846, user: no expandable block, which reverses the collapsible Metadaten of #244 and #594): the source with its icon, then the creation date as a date without the time of day, then "An {n} Tagen eingeplant" with its TaskCarryOverDots from day 2 on (#1130, user: it moved here from under the title; `carry-over-line`, the same words as the card dots' name), then the ad-hoc badge when the task is ad-hoc work (#886: here and not under the title, which keeps the title block short; it wraps with the line on a narrow drawer)
- Each fact is its own element, no separator character (#594); the line wraps on a narrow drawer
- The id is not shown: the task menu copies it (TaskSheetMenu, #846)
- Read-only text, no heading: the facts need no name and the section is no stop for heading navigation
-->
<template>
  <p class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted" data-testid="task-metadata">
    <span class="flex items-center gap-1.5" data-testid="task-detail-source">
      <UIcon :name="icon" class="size-4 shrink-0" aria-hidden="true" />
      {{ source ?? t('task.detail.sourceLocal') }}
    </span>
    <span data-testid="task-detail-created">{{ t('task.detail.created', { date: createdAt }) }}</span>
    <span v-if="carryOverDay" class="flex items-center gap-1.5" data-testid="carry-over-line">
      <TaskCarryOverDots :day="carryOverDay" decorative />
      {{ t('task.carryOver.label', { n: carryOverDay }) }}
    </span>
    <UBadge v-if="adhoc" color="neutral" variant="subtle" icon="i-ph-lightning" data-testid="task-adhoc-label">{{ t('task.detail.adhocBadge') }}</UBadge>
  </p>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import TaskCarryOverDots from '~/components/task/TaskCarryOverDots.vue';

defineOptions({ name: 'TaskDetailMetadata' });

const { t } = useI18n();

withDefaults(defineProps<{
  /** Source label (e.g. "Notion"); null for a local task */
  source?: string | null;
  /** The source's bundled icon (`SOURCE_META`) */
  icon: string;
  /** Creation date, already formatted for display (date only) */
  createdAt: string;
  /** Ad-hoc work (#796): shows the badge */
  adhoc?: boolean;
  /** Days the task has been planned (#99); the line shows from day 2, nothing when unset */
  carryOverDay?: number;
}>(), {
  carryOverDay: undefined,
  source: null,
  adhoc: false,
});
</script>
