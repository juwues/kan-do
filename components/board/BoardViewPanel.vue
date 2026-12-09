<!--
@component BoardViewPanel
@kind block
@category navigation
@description Content of the view popover behind the app bar's sliders icon (#1131): every view option of the board place that shows, in one panel: Filtern (topics and priorities), Anzeigen (Karten stapeln, Bahnen), then the link of Heute and Alle
@usage Rendered inside the UPopover of BoardViewTrigger; reads `useBoardView`, `useBoardGrouping` and `useBoardViewLink`, no props
@avoid Not the Mehr panel (MorePanel: pages and the day's actions) and not where the board says a filter is on (BoardFocusBar's pill).
@responsibility
- Groups set apart by hairlines like the Mehr panel (#431): one heading level (SectionHeader `label`, h2), no heading inside a group; each heading names its `section`
- Filtern: topic chips and priority chips (ChoiceChip toggles with `aria-pressed`, several at once, the count of cards beside each); "Filter entfernen" in the heading row only while a filter is on. No topics on the board: no Thema group
- More than 6 topics (D4): one Thema row with the picked value opens a sub page in the same panel (a back row "Thema", named "Zurück: Thema" so the name keeps the visible word, a check list of topics with counts); the back row gets focus on entry and returns focus to the Thema row
- Never taller than the room above or below the icon: the panel scrolls inside the popover (a short or landscape phone)
- Anzeigen: "Karten stapeln" (switch, with the stack-by chips under it, named "Stapeln nach"; their room is held on a phone, MorePanel's former row, #602) and Bahnen (one chip per offered key; Speicherort only with several storage locations), the label says where they apply on this place
- Link: a switch with a hint line (USwitch `description`), its label and hint say what linking does and what it means while on; the label is also its `aria-label` (reka reads a label's text once)
- Every change applies to the place that shows (both while linked); the columns behind the open panel update at once
- Task text (topic names) is private: `data-private`
-->
<template>
  <div class="board-view-panel max-h-(--reka-popover-content-available-height) w-80 max-w-full overflow-y-auto p-2" data-testid="view-panel">
    <template v-if="level === 'topics'">
      <!-- The topic sub page (D4): back row, then the check list -->
      <div data-testid="view-topic-page">
        <UButton
          ref="backRef"
          color="neutral"
          variant="ghost"
          block
          class="justify-start"
          :icon="ICONS.back"
          :aria-label="backLabel"
          data-testid="view-topic-back"
          @click="closeTopics"
        >
          {{ t('board.view.topic') }}
        </UButton>
        <div role="group" :aria-label="t('board.view.topic')" class="flex flex-col gap-1 p-2">
          <UCheckbox
            v-for="choice in topicChoices"
            :key="choice.topic"
            :model-value="filter.topics.includes(choice.topic)"
            :aria-label="t('board.focus.chip', { topic: choice.topic, n: choice.count }, choice.count)"
            data-testid="view-topic-check"
            class="py-1.5"
            @update:model-value="toggleTopic(choice.topic)"
          >
            <template #label>
              <span class="flex min-w-0 items-baseline gap-2">
                <span class="min-w-0 wrap-break-word" data-private>{{ choice.topic }}</span>
                <span class="text-muted tabular-nums" aria-hidden="true">{{ choice.count }}</span>
              </span>
            </template>
          </UCheckbox>
        </div>
      </div>
    </template>
    <template v-else>
      <section :aria-labelledby="filterHeadingId">
        <div class="flex min-h-9 items-center justify-between gap-2 px-2 pt-2">
          <SectionHeader :id="filterHeadingId" tag="h2" size="label" class="mb-0">{{ t('board.view.filterHeading') }}</SectionHeader>
          <UButton
            v-if="filterCount > 0"
            color="neutral"
            variant="ghost"
            class="-my-2 -me-1"
            data-testid="view-clear-filters"
            @click="clearFilters"
          >
            {{ t('board.view.clearFilters') }}
          </UButton>
        </div>
        <div class="space-y-3 p-2">
          <template v-if="topicChoices.length > 0">
            <div v-if="topicChoices.length <= TOPIC_CHIP_LIMIT">
              <p :id="topicLabelId" class="mb-1.5 text-xs text-muted">{{ t('board.view.topic') }}</p>
              <div role="group" :aria-labelledby="topicLabelId" class="flex flex-wrap gap-1.5" data-testid="view-topics">
                <ChoiceChip
                  v-for="choice in topicChoices"
                  :key="choice.topic"
                  class="max-w-full"
                  :picked="filter.topics.includes(choice.topic)"
                  :aria-pressed="filter.topics.includes(choice.topic)"
                  :aria-label="t('board.focus.chip', { topic: choice.topic, n: choice.count }, choice.count)"
                  data-testid="view-topic-chip"
                  @click="toggleTopic(choice.topic)"
                >
                  <span class="min-w-0 truncate" data-private>{{ choice.topic }}</span>
                  <span class="tabular-nums opacity-70" aria-hidden="true">{{ choice.count }}</span>
                </ChoiceChip>
              </div>
            </div>
            <UButton
              v-else
              ref="topicRowRef"
              color="neutral"
              variant="ghost"
              block
              class="justify-between"
              :trailing-icon="ICONS.forward"
              data-testid="view-topic-row"
              @click="openTopics"
            >
              <span class="flex min-w-0 flex-1 items-baseline justify-between gap-2">
                <span>{{ t('board.view.topic') }}</span>
                <span class="min-w-0 truncate text-muted" data-private>{{ topicValue }}</span>
              </span>
            </UButton>
          </template>
          <div>
            <p :id="priorityLabelId" class="mb-1.5 text-xs text-muted">{{ t('board.view.priority') }}</p>
            <div role="group" :aria-labelledby="priorityLabelId" class="flex flex-wrap gap-1.5" data-testid="view-priorities">
              <ChoiceChip
                v-for="choice in priorityChoices"
                :key="choice.value"
                :picked="filter.priorities.includes(choice.value)"
                :aria-pressed="filter.priorities.includes(choice.value)"
                data-testid="view-priority-chip"
                @click="togglePriority(choice.value)"
              >
                {{ getPriorityLabel(choice.value) }}
                <span class="tabular-nums opacity-70" aria-hidden="true">{{ choice.count }}</span>
              </ChoiceChip>
            </div>
          </div>
        </div>
      </section>
      <USeparator class="my-1" />
      <section :aria-labelledby="showHeadingId">
        <SectionHeader :id="showHeadingId" tag="h2" size="label" class="px-2 pt-2">{{ t('board.view.showHeading') }}</SectionHeader>
        <div class="space-y-4 p-2">
          <div>
            <UFormField>
              <USwitch
                :model-value="groupingEnabled"
                :label="t('board.sync.stackCards')"
                data-testid="view-stack"
                @update:model-value="setGroupingEnabled"
              />
              <template #help>
                <span class="text-xs max-md:text-body">{{ t('board.sync.stackHelp') }}</span>
              </template>
            </UFormField>
            <!-- Aligned with MorePanel's former stacking row (#602, #610): on a phone the panel grows upward, so the chips' room is held while stacking is off and the switch stays under the finger; desktop opens the row in place -->
            <UCollapsible :open="groupingEnabled || isPhone">
              <template #content>
                <div
                  role="group"
                  :aria-label="t('board.view.stackBy')"
                  :inert="!groupingEnabled"
                  class="flex flex-wrap gap-1.5 pt-3"
                  :class="{ invisible: !groupingEnabled }"
                  data-testid="view-stack-by"
                >
                  <ChoiceChip
                    v-for="option in groupingOptions"
                    :key="option.value"
                    :picked="effectiveGroupKey === option.value"
                    :aria-pressed="effectiveGroupKey === option.value"
                    @click="setGroupingKey(option.value)"
                  >
                    {{ option.label }}
                  </ChoiceChip>
                </div>
              </template>
            </UCollapsible>
          </div>
          <div>
            <p :id="lanesLabelId" class="mb-1.5 text-xs text-muted">{{ t(place === 'all' ? 'board.view.lanesAll' : 'board.view.lanesToday') }}</p>
            <div role="group" :aria-labelledby="lanesLabelId" class="flex flex-wrap gap-1.5" data-testid="view-lanes">
              <ChoiceChip
                v-for="key in laneChoices"
                :key="key"
                :picked="laneKey === key"
                :aria-pressed="laneKey === key"
                :data-testid="`view-lane-${key}`"
                @click="setLanes(key)"
              >
                {{ laneName(key) }}
              </ChoiceChip>
            </div>
          </div>
        </div>
      </section>
      <USeparator class="my-1" />
      <div class="p-2">
        <!-- reka reads the label's text once for the switch's name: the changing label is passed as its aria-label too -->
        <USwitch
          :model-value="linked"
          :label="linkLabel"
          :aria-label="linkLabel"
          :description="linked ? t('board.view.linkHintOn') : t('board.view.linkHintOff', { place: otherName })"
          data-testid="view-link"
          @update:model-value="setLinked"
        />
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import ChoiceChip from '~/components/ui/ChoiceChip.vue'
import SectionHeader from '~/components/ui/SectionHeader.vue'
import { ICONS } from '~/lib/icons'
import { TOPIC_CHIP_LIMIT, useBoardView } from '~/composables/useBoardView'
import { useBoardViewLink } from '~/composables/useBoardViewLink'
import { useBoardGrouping } from '~/composables/useBoardGrouping'
import { useIsPhone } from '~/composables/useIsDesktop'
import { getPriorityLabel } from '~/utils/taskStatusMappings'
import type { LaneKey } from '~/types/boardGrouping'

defineOptions({ name: 'BoardViewPanel' })

const { t } = useI18n()
const filterHeadingId = useId()
const showHeadingId = useId()
const topicLabelId = useId()
const priorityLabelId = useId()
const lanesLabelId = useId()

const {
  place, filter, filterCount, topicChoices, priorityChoices, laneChoices, laneKey,
  toggleTopic, togglePriority, clearFilters, setLanes,
} = useBoardView()
const { groupingOptions, groupingEnabled, effectiveGroupKey, setGroupingEnabled, setGroupingKey } = useBoardGrouping()
const { linked, otherName, setLinked } = useBoardViewLink()
const isPhone = useIsPhone()
/** The back row's name keeps its visible word (WCAG 2.5.3): "Zurück: Thema" */
const backLabel = computed(() => `${t('common.back')}: ${t('board.view.topic')}`)
const linkLabel = computed(() => (linked.value ? t('board.view.linkOn') : t('board.view.linkOff', { place: otherName.value })))

const LANE_NAMES: Record<LaneKey, string> = {
  off: 'board.view.laneOff',
  topic: 'board.grouping.topic',
  priority: 'board.grouping.priority',
  activity: 'board.grouping.activity',
  source: 'board.view.laneSource',
}
const laneName = (key: LaneKey) => t(LANE_NAMES[key])

/** The Thema row's value (D4): every topic, the one picked, or how many are picked */
const topicValue = computed(() => {
  const picked = filter.value.topics
  if (picked.length === 0) return t('board.view.topicAll')
  if (picked.length === 1) return picked[0]
  return t('board.view.topicCount', { n: picked.length })
})

/** The panel's level: the main panel or the topic sub page (D4) */
const level = ref<'root' | 'topics'>('root')
const backRef = ref<{ $el?: HTMLElement } | null>(null)
const topicRowRef = ref<{ $el?: HTMLElement } | null>(null)

async function openTopics() {
  level.value = 'topics'
  await nextTick()
  backRef.value?.$el?.focus()
}

async function closeTopics() {
  level.value = 'root'
  await nextTick()
  topicRowRef.value?.$el?.focus()
}
</script>

