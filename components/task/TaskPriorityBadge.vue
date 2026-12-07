<!--
@component TaskPriorityBadge
@kind primitive
@category display
@description Visual indicator for task priority level (low, regular, high; #617): one badge size, the UBadge default; the tooltip and the accessible name say the level ("Priorität: Hoch"), so the footer's grey look (#1055) can show the icon alone
@usage Used within task cards to display priority status
@avoid Only the three priority levels on a card; statuses are columns, not badges.
@responsibility
- Displays appropriate priority indicator based on task priority level
- Done cards show no priority badge (#124, TaskCard)
- The label sits in `.priority-label`; the card footer's grey look (`assets/css/task-footer.css`, #1055) hides it visually on the card footer (it stays in the accessibility tree) and keeps the icon, so the tooltip names the level
- One size (the UBadge `md`, 12 px text) and one neutral look; only High is tinted (the warning wash), so "Hoch" is the one tinted badge on a card (kd#180)
-->
<template>
  <UTooltip :text="tooltip">
    <UBadge
      variant="soft"
      color="neutral"
      :icon="priorityIcon"
      class="priority bg-muted"
      :class="prioCssClass"
      :aria-label="tooltip"
    >
      <span class="priority-label">{{ priorityLabel }}</span>
    </UBadge>
  </UTooltip>
</template>

<script setup lang="ts">
import { getPriorityLabel } from "~/utils/taskStatusMappings";
import { useI18n } from "vue-i18n";
import { HIGH, normalizePriority } from "~/lib/priority";

defineOptions({ name: 'TaskPriorityBadge' });

const { t } = useI18n();

/**
 * Props
 * @prop {number|string} priority Task priority level (1-3; no priority reads as Normal, a stored 4 as High)
 */
const props = defineProps<{
  /** Task priority level (number 1-3) */
  priority: number | string;
}>();

/**
 * The level 1-3 (no priority reads as Normal, #653)
 */
const priorityValue = computed(() => normalizePriority(props.priority));

/**
 * Converts priority value to a alphanumeric label
 */
const priorityLabel = computed(() => {
  const level = priorityValue.value;
  return getPriorityLabel(level);
});

/** "Priorität: Hoch": the tooltip and the accessible name, so the level is named even where the label is hidden (#1055) */
const tooltip = computed(() => t('task.priorityTooltip', { priority: priorityLabel.value }));

/**
 * Icon displayed for active tasks based on priority level
 */
const priorityIcon = computed(() => {
  switch (priorityValue.value) {
    case 2:
      return "i-ph-number-circle-two";
    case HIGH:
      return "i-ph-exclamation-mark";
    default:
      return "i-ph-number-circle-one";
  }
});

/**
 * CSS class for styling: only High carries a tint (the warning tone, DESIGN.md "Colour"), by level
 * alone, so the same level looks the same on every board (#617, replaces the board-relative tint of #504)
 */
const prioCssClass = computed(() => (priorityValue.value === HIGH ? "priority-high" : ""));
</script>

<style scoped>
/* Priority badge colors mapped to semantic tokens */

.priority-high {
  background-color: var(--ui-color-warning-100);
  color: var(--ui-color-warning-700);
}
</style>
