<!--
@component BoardColumnItem
@kind compound
@category layout
@description One entry of a standard column's task list: a collapsed stack, the header row of an expanded one, or a sortable card.
@usage
- `<BoardColumnItem :item="item" :task-status="status" :static-mode="false" @open="openTask" />`
- Rendered by `BoardColumn`, one per list item
@avoid
- Not for the "Jetzt" column (`BoardColumnProgressContent`) and not for a card outside a column list
- For a static card use `TaskCard` directly
@responsibility
- Renders a lane's label (#1131) as a SectionHeader `label` (h3): not a sortable, no drag, no drop; 20 px above it, none for the column's first lane, which rises into the room under the column title while the list sets `task-list--lane-lift` (#1266: the first card keeps its height with or without lanes) and fades out while Erledigt's drop hint takes that room (`task-list--lane-hint`)
- Renders the capacity divider (#132) as BoardCapacityDivider: not a sortable, no drag, no drop, like a gap
- Renders the slot of a card deleted inside its undo window as TaskDeletedGap (#422): not a sortable, no drag, no drop
- Renders a collapsed group as TaskStack (one sortable by its front task, #150), the header row of an expanded one as TaskStackHeader (not a
  sortable: it sits next to the sortables, never inside one), anything else as SortableTaskWrapper >
  context menu > TaskCard (the same markup for an ungrouped card, a single-card group and a member of
  an expanded stack)
- `todayExtra` (#797): the item is a Jetzt or Wartet card that BoardColumn lists in "Für heute" on the place "Alle"; it stays a sortable of its own status and its card shows the status badge
- Has exactly one root element per item (no fragment). dnd-kit moves the dragged wrapper next to its
  target and Vue removes a fragment by walking its anchors: a card that sat in another card's
  fragment would be removed with it (#146). One root node per item keeps the list flat.
-->
<template>
  <SectionHeader
    v-if="item.kind === 'lane'"
    tag="h3"
    size="label"
    class="mx-auto w-full max-w-(--task-card-max-width) px-3 wrap-anywhere"
    :class="item.first ? 'mt-0 transition-opacity duration-(--duration-fast) in-[.task-list--lane-hint]:opacity-0 in-[.task-list--lane-lift]:mt-(--lane-label-lift)' : 'mt-5'"
    data-testid="board-lane-label"
    :data-lane-id="laneIdOfItemKey(item.key)"
    data-private
  >
    {{ item.label }}
  </SectionHeader>
  <board-capacity-divider v-else-if="item.kind === 'capacity'" />
  <task-deleted-gap v-else-if="item.kind === 'gap'" :gap="item.gap" />
  <task-stack
    v-else-if="item.kind === 'stack'"
    :stack-key="item.groupKey"
    :label="item.label"
    :tasks="item.tasks"
    :muted="item.muted"
    :task-status="taskStatus"
    :sortable-index="item.sortableIndex"
    :style="{ '--item-index': item.itemIndex }"
    @expand="onExpand"
  />
  <task-stack-header
    v-else-if="item.kind === 'stack-header'"
    :group-key="item.groupKey"
    :label="item.label"
    :count="item.count"
    :first-task="item.firstTask"
    @close="onClose"
  />
  <sortable-task-wrapper
    v-else
    :task-id="item.task.id"
    :index="item.sortableIndex"
    :task-status="taskStatus"
    :from-stack="item.fromStack"
    :stack-position="item.stackPosition"
    :stack-index="item.stackIndex"
    :stack-size="item.stackSize"
    :stack-label="item.stackLabel"
    :today-extra="todayExtra"
  >
    <task-card-context-menu v-if="!staticMode" :task="item.task">
      <task-card
        :task="item.task"
        :muted="item.muted"
        :status-badge="todayExtra"
        :style="{ '--item-index': item.itemIndex }"
        @open="(id) => emit('open', id)"
      />
    </task-card-context-menu>
    <task-card
      v-else
      :task="item.task"
      :muted="item.muted"
      :status-badge="todayExtra"
      :style="{ '--item-index': item.itemIndex }"
    />
  </sortable-task-wrapper>
</template>

<script setup lang="ts">
import TaskCard from "~/components/task/TaskCard.vue";
import TaskCardContextMenu from "~/components/task/TaskCardContextMenu.vue";
import BoardCapacityDivider from "~/components/board/BoardCapacityDivider.vue";
import SectionHeader from "~/components/ui/SectionHeader.vue";
import TaskDeletedGap from "~/components/task/TaskDeletedGap.vue";
import TaskStack from "~/components/task/TaskStack.vue";
import TaskStackHeader from "~/components/task/TaskStackHeader.vue";
import SortableTaskWrapper from "~/components/board/SortableTaskWrapper.vue";
import { laneIdOfItemKey } from "~/utils/columnItems";
import type { ColumnItem } from "~/types/columnItem";
import type { TaskStatus } from "~/types/taskStatus";

defineOptions({ name: "BoardColumnItem" });

const props = defineProps<{
  item: ColumnItem;
  taskStatus: TaskStatus;
  /** Static boards (no navigation, no context menu) */
  staticMode: boolean;
  /** A Jetzt or Wartet card listed in "Für heute" on the place "Alle" (#797): `taskStatus` is the task's own status, the card names it in a badge */
  todayExtra?: boolean;
}>();

const emit = defineEmits<{
  /** A card passed TaskCard's guards; the column owns navigation */
  open: [id: string];
  /** A collapsed stack asks to expand; `source` tells where focus should go */
  expand: [groupKey: string, source: "pointer" | "keyboard", event?: MouseEvent];
  /** "Schließen" in an expanded group's header row */
  closeStack: [groupKey: string, source: "pointer" | "keyboard"];
}>();

function onClose(source: "pointer" | "keyboard") {
  if (props.item.kind === "stack-header") emit("closeStack", props.item.groupKey, source);
}

function onExpand(source: "pointer" | "keyboard", event?: MouseEvent) {
  if (props.item.kind === "stack") emit("expand", props.item.groupKey, source, event);
}
</script>

