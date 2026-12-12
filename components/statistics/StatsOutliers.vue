<!--
@component StatsOutliers
@kind component
@category display
@description The Q3 proof: the tasks of the last 4 weeks that overran their timebox most; each opens the task detail.
@usage
- `<StatsOutliers :outliers="review.outliers" @open="openTask" />`
- Open Q3 tile, under the patterns
@avoid
- Only the Q3 proof list on the Statistik page
@responsibility
- List up to five completed tasks (title, planned vs. taken time) as buttons
- Emit `open` with the task id; the page owns the detail modal
-->
<template>
  <div>
    <SectionHeader tag="h3" size="sub">{{ t('statistics.outliers.heading') }}</SectionHeader>
    <EmptyNote v-if="outliers.length === 0" class="mt-3">{{ t('statistics.outliers.empty') }}</EmptyNote>
    <ul v-else class="mt-3 divide-y divide-default" data-testid="stats-outliers">
      <ListRow
        v-for="outlier in outliers"
        :key="outlier.record.taskId"
        action
        @click="emit('open', outlier.record.taskId)"
      >
        <span class="flex flex-col gap-1 md:flex-row md:items-baseline md:justify-between md:gap-6">
          <span class="min-w-0 truncate text-default" data-private>{{ outlier.record.title }}</span>
          <span class="shrink-0 text-sm text-muted tabular-nums">
            {{ t('statistics.outliers.detail', { planned: formatDuration(outlier.record.timeBoxSeconds, 'spaced'), spent: formatDuration(outlier.record.actualTimeSpentSeconds, 'spaced') }) }}
          </span>
        </span>
      </ListRow>
    </ul>
  </div>
</template>

<script setup lang="ts">
import SectionHeader from '~/components/ui/SectionHeader.vue'
import { useI18n } from 'vue-i18n'
import EmptyNote from '~/components/ui/EmptyNote.vue'
import ListRow from '~/components/ui/ListRow.vue'
import { useLocaleFormat } from '~/composables/useLocaleFormat'
import type { Outlier } from '~/lib/statisticsReview'

defineOptions({ name: 'StatsOutliers' })

defineProps<{ outliers: Outlier[] }>()
const emit = defineEmits<{ open: [taskId: string] }>()
const { t } = useI18n()
const { formatDuration } = useLocaleFormat()
</script>
