<!--
@component TaskSourceIcon
@kind primitive
@category display
@description The source a task belongs to, as a small muted icon.
@usage
- `<TaskSourceIcon :source="task.source" />` at the start of the TaskCard footer
- Show it only on a board that holds tasks from 2+ sources
@avoid Not on a board whose tasks all come from one source.
@responsibility
- Maps a source to its bundled icon (`ph` and the `kdsource` marks, no remote fetch, ADR 012; the monochrome Notion and Todoist marks (#904), muted text colour, no brand colour)
- Names the source for assistive tech ("Lokal", "Notion", "Erinnerungen") and for hover; shows no visible text
- Is not focusable and not interactive, so it adds no tab stop and is no drag handle
- 16 px, in the muted text colour
-->
<template>
  <UIcon
    :name="meta.icon"
    class="task-source-icon size-4 shrink-0 text-muted"
    role="img"
    :aria-label="label"
    :title="label"
    data-testid="task-source-icon"
    :data-source="source"
  />
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { SourceId } from '~/types/taskSource'
import { sourceMetaOf } from '~/utils/sourceMeta'

defineOptions({ name: 'TaskSourceIcon' })

const props = defineProps<{
  /** Source of the task the icon sits on */
  source: SourceId
}>()

const { t } = useI18n()
const meta = computed(() => sourceMetaOf(props.source))
const label = computed(() => t(meta.value.nameKey))
</script>
