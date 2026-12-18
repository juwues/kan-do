<!--
@component ColumnSortingControl
@kind component
@category action
@description The per-column sort menu: a round sort button in the column title row that sets the sort field and direction of one column.
@usage
- `<ColumnSortingControl :status="status" :sorting="sorting" :away="tasks.length < 2" @change="setSorting" />`
- Rendered by `BoardColumn` into `BoardColumnHeader`'s `sort` slot, left of the title (the add button hangs right of it)
@avoid
- Not a board-wide control: it sorts one column only; stacking and lanes live in `BoardViewPanel`
- Not the add button beside it (`BoardColumnHeader`)
@responsibility
- A round icon button (#1266): the button theme's `data-round="md"`, neutral ghost `square`, the look of the header's add button (32 px, 44 px on a phone); it rests on the quiet icon buttons' grey (`text-muted`) and darkens to `text-default` on hover, press and while its menu is open (DESIGN.md "The One Grey for Quiet Icon Buttons Rule"), no call-site colour
- Shown at rest, no hover reveal (#1266 D1); `away` (fewer than two cards) fades it out of sight, the tab order and the reader's tree with its place kept, so the add button after it never moves
- The icon shows the active mode (#1336 D1): two arrows, one up and one down, for manual order, bars narrow to wide for an ascending sort and wide to narrow for a descending one, the arrow always down in the sorted modes; the dot (UChip, primary, at the icon's corner, not inset, so it never covers the up arrow's head) shows while the column sorts otherwise than its own default (`isDefaultSorting`: Offen manual, Wartet longest wait, Erledigt first completed), and the accessible name, which is also the tooltip, says the active sort and, with the dot, that it is changed
- List the sort options for the column's status, mark the active one; emit `change` (field, direction)
-->
<template>
  <div data-testid="column-sorting-control" class="flex" :data-sort-changed="changed ? '' : undefined">
    <UDropdownMenu
      v-model:open="open"
      :items="items"
      :content="{ side: 'bottom', align: 'center', collisionPadding: 8 }"
      :ui="{
        content: 'w-max min-w-48 max-w-(--reka-dropdown-menu-content-available-width)',
        itemLabel: 'whitespace-normal',
        itemDescription: 'whitespace-normal'
      }"
    >
      <UTooltip :text="label" :disabled="isPhone || open || away" ignore-non-keyboard-focus>
        <UButton
          color="neutral"
          variant="ghost"
          square
          data-round="md"
          class="column-sort-button"
          :class="{ 'opacity-0 disabled:opacity-0': away }"
          :inert="away || undefined"
          :aria-label="label"
        >
          <UChip :show="changed" color="primary" size="md">
            <UIcon :name="icon" class="size-5" aria-hidden="true" />
          </UChip>
        </UButton>
      </UTooltip>
    </UDropdownMenu>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useIsPhone } from '~/composables/useIsDesktop';
import { isDefaultSorting } from '~/lib/columnSorting';
import { TaskStatus } from '~/types/taskStatus';
import type { SortField, SortDirection, ColumnSorting } from '~/types/state';

defineOptions({ name: 'ColumnSortingControl' });

const { t } = useI18n();
const isPhone = useIsPhone();

const props = defineProps<{
  status: TaskStatus;
  sorting: ColumnSorting | undefined;
  /** Fewer than two cards: nothing to sort. Invisible and out of reach, its place kept in the title row */
  away?: boolean;
}>();

const emit = defineEmits<{
  (e: 'change', field: SortField, direction: SortDirection): void;
}>();

const open = ref(false);
// A column that drops below two cards closes an open menu: its trigger is out of reach
watch(() => props.away, (away) => { if (away) open.value = false; });

interface SortOption {
  field: SortField;
  direction: SortDirection;
  label: string;
  /** Direction hint; shown as the item description and appended in the name. */
  hint?: string;
}

const currentSort = computed(() => props.sorting || { field: 'manual', direction: 'asc' });

const options = computed<SortOption[]>(() => {
  const manual: SortOption = { field: 'manual', direction: 'asc', label: t('board.sort.manual') };

  if (props.status === TaskStatus.Done) {
    return [
      manual,
      { field: 'dateCompleted', direction: 'asc', label: t('board.sort.completedFirst'), hint: t('board.sort.oldestOnTop') },
      { field: 'dateCompleted', direction: 'desc', label: t('board.sort.completedLast'), hint: t('board.sort.newestOnTop') }
    ];
  }
  if (props.status === TaskStatus.Waiting) {
    return [
      manual,
      { field: 'dateUpdated', direction: 'asc', label: t('board.sort.longestWait') },
      { field: 'dateUpdated', direction: 'desc', label: t('board.sort.shortestWait') }
    ];
  }
  // Open & Progress
  return [
    manual,
    { field: 'priority', direction: 'desc', label: t('board.sort.priority'), hint: t('board.sort.highestFirst') },
    { field: 'dateCreated', direction: 'desc', label: t('board.sort.created'), hint: t('board.sort.newestFirst') },
    { field: 'dateCreated', direction: 'asc', label: t('board.sort.created'), hint: t('board.sort.oldestFirst') }
  ];
});

const isActive = (option: SortOption) =>
  currentSort.value.field === option.field
  && (option.field === 'manual' || currentSort.value.direction === option.direction);

const activeOption = computed(() => options.value.find(isActive));

/** The active sort in words ("Priorität, höchste zuerst") */
const currentLabel = computed(() => {
  const option = activeOption.value;
  if (!option) return t('board.sort.default');
  return option.hint && option.field !== 'manual' ? `${option.label}, ${option.hint}` : option.label;
});

/** The icon of the active mode (#1336): manual by hand (two arrows), ascending or descending by the order of values */
const icon = computed(() => {
  if (currentSort.value.field === 'manual') return 'i-lucide-arrow-up-down';
  return currentSort.value.direction === 'asc' ? 'i-lucide-arrow-down-narrow-wide' : 'i-lucide-arrow-down-wide-narrow';
});

/** The column sorts otherwise than it starts: the dot */
const changed = computed(() => !isDefaultSorting(props.status, props.sorting));

/** Accessible name and tooltip: what the button does, the active sort, and with the dot that it is changed */
const label = computed(() => t(changed.value ? 'board.sort.triggerChanged' : 'board.sort.trigger', { sort: currentLabel.value }));

const items = computed(() => [
  [{ type: 'label' as const, label: t('board.sort.groupLabel') }],
  options.value.map((option) => ({
    label: option.label,
    ...(option.hint ? { description: option.hint } : {}),
    type: 'checkbox' as const,
    checked: isActive(option),
    onSelect: () => emit('change', option.field, option.direction)
  }))
]);
</script>
