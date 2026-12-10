<!--
@component TaskTimeTracking
@kind component
@category input
@description "Zeiterfassung" of the task sheet (#1130, choice 2C): time spent and timebox as one sentence ("30 min von 1 h genutzt") with a thin line of the used share under it; both values editable in place; without a timebox it reads "0 min erfasst" and offers one.
@usage <TaskTimeTracking :spent-seconds="liveTimeSpent(task)" :box-seconds="task.timeBoxSeconds" :suggestion="suggestedMinutes" @set-spent="…" @set-box="…" /> among TaskDetailContent's property rows; it brings its own row "Zeiterfassung"
@avoid Only the task sheet's time row. The card shows the share as TaskProgressChip, the end of the day as DayCloseTimebox; the Jetzt card's own offer is TaskTimeboxNudge; the add form keeps its Timebox row.
@responsibility
- The sentence comes from one i18n message per case (`task.timeTracking.used` / `.tracked`) with the values as slots, so the word order is the locale's; the words are muted, the values are PropertyValueTriggers (dotted rule), named "Aufgewendete Zeit ändern" / "Timebox ändern" around their visible value
- A value opens a MinutesField in its place (minutes; named "Aufgewendete Zeit in Minuten" / "Timebox in Minuten"): Enter or leaving the field saves, Escape cancels (and stops there, the sheet stays open); a value that is not a whole number from 0 to 9999 is not saved; an unchanged field writes nothing (a running total of 30 min 5 s stays as it is); a timebox of 0 or empty removes it. After Enter or Escape the focus returns to the value
- With a timebox: a 4 px line (the used share, primary; full and warning over the box); only over the box the note "{time} über der Timebox" in the warning text tone (`text-warning-700`, AA on the sheet) under it. There is no "{time} übrig" note (#1130, test round 3: user, "remove time left line"): the sentence and the line say how much is used, and what is left is a subtraction away. The line is decorative: the sentence says it
- Its own TaskPropertyRow "Zeiterfassung" holds the sentence, the line and, over the box, the note; the offer sits under the row across the whole property column (D5 of #1130: the value column, 220 px at 1280, holds no four chips, let alone a suggestion)
- Without a timebox: the offer "Timebox hinzufügen?" (the card nudge's question, aligned with TaskTimeboxNudge) as a group of ChoiceChips in one row: 15, 30, 60 min (`TIMEBOX_OFFER_MINUTES`), "Eigene" (named "Eigene Dauer") opening a MinutesField; a suggestion (`useTimeboxSuggestion`) leads as "Vorschlag {n} min" and replaces the preset nearest to it, so the row keeps four chips (D3). One click sets the box. The chips are small (#1130, test round 2: user, "smaller"): 28 px high with `text-xs` and 8 px side padding, set through `--field-h` on the chip row (`.task-time-tracking__chips`, task-detail.css), so the "Eigene" field matches; a phone keeps the 44 px touch floor (#592) and only gets the smaller text and padding
- On a phone each value button carries an invisible 44 px wide hit area (`::after`, 12 px past the text on both sides, so even "1 h" reaches 44; the dotted rule stays as long as the text, #592, gate fix of the phone hit-area sweep); a desktop button keeps its own box
- Live: the spent value follows a running timer (the host passes `liveTimeSpent`); an open field keeps the value it opened with
- Emits only; the host writes (time spent through the store's `setTimeSpent`, the timebox through `editTask`)
-->
<template>
  <div class="task-time-tracking" data-testid="time-tracking">
    <TaskPropertyRow :label="t('task.timeTracking.label')">
    <div class="task-time-tracking__main">
    <i18n-t
      :keypath="hasBox ? 'task.timeTracking.used' : 'task.timeTracking.tracked'"
      tag="p"
      scope="global"
      class="task-time-tracking__sentence"
      data-testid="time-tracking-sentence"
    >
      <template #spent>
        <MinutesField
          v-if="editing === 'spent'"
          ref="spentField"
          v-model.number="draft"
          min="0"
          :max="MAX_MINUTES"
          step="1"
          inputmode="numeric"
          :aria-label="t('task.field.timeSpentInMinutes')"
          data-testid="time-spent-edit-input"
          @keydown.enter.prevent="commit"
          @keydown.esc.stop.prevent="cancel"
          @blur="onBlur"
        />
        <PropertyValueTrigger
          v-else
          ref="spentButton"
          :class="HIT_AREA"
          :aria-label="`${t('task.timeTracking.changeSpent')}: ${spentText}`"
          data-testid="time-spent-value"
          @click="startEdit('spent')"
        >
          <span class="tabular-nums">{{ spentText }}</span>
        </PropertyValueTrigger>
      </template>
      <template #box>
        <MinutesField
          v-if="editing === 'box'"
          ref="boxField"
          v-model.number="draft"
          min="0"
          :max="MAX_MINUTES"
          step="1"
          inputmode="numeric"
          :aria-label="t('task.timeTracking.boxField')"
          data-testid="timebox-edit-input"
          @keydown.enter.prevent="commit"
          @keydown.esc.stop.prevent="cancel"
          @blur="onBlur"
        />
        <PropertyValueTrigger
          v-else
          ref="boxButton"
          :class="HIT_AREA"
          :aria-label="`${t('task.timeTracking.changeBox')}: ${boxText}`"
          data-testid="timebox-value"
          @click="startEdit('box')"
        >
          <span class="tabular-nums">{{ boxText }}</span>
        </PropertyValueTrigger>
      </template>
    </i18n-t>

    <template v-if="hasBox">
      <div class="task-time-tracking__line" :class="{ 'is-over': over }" :style="{ '--used': `${usedShare}%` }" aria-hidden="true" data-testid="time-tracking-line">
        <span />
      </div>
      <p v-if="over" class="text-sm font-medium tabular-nums text-warning-700" data-testid="time-over">
        {{ t('task.timeTracking.over', { time: overText }) }}
      </p>
    </template>
    </div>
    </TaskPropertyRow>

    <!-- No timebox: the offer, one row (D3). The card nudge's question and presets; "Eigene" opens a field in its place -->
    <div v-if="!hasBox" role="group" :aria-labelledby="questionId" class="task-time-tracking__offer" data-testid="timebox-offer">
      <p :id="questionId" class="text-sm text-muted">{{ t('task.timeboxNudge.question') }}</p>
      <div class="task-time-tracking__chips">
        <ChoiceChip
          v-for="chip in offers"
          :key="chip.minutes"
          :data-testid="chip.suggested ? 'timebox-offer-suggestion' : 'timebox-offer-preset'"
          @click="pick(chip.minutes)"
        >
          {{ chip.suggested ? t('task.property.suggest', { n: chip.minutes }) : t('task.timeboxNudge.preset', { minutes: chip.minutes }) }}
        </ChoiceChip>
        <MinutesField
          v-if="editing === 'custom'"
          ref="customField"
          v-model.number="draft"
          min="1"
          :max="MAX_MINUTES"
          step="1"
          inputmode="numeric"
          :aria-label="t('task.timeTracking.boxField')"
          data-testid="timebox-offer-custom-input"
          @keydown.enter.prevent="commit"
          @keydown.esc.stop.prevent="cancel"
          @blur="onBlur"
        />
        <ChoiceChip
          v-else
          ref="customButton"
          :aria-label="t('task.timeboxNudge.custom')"
          data-testid="timebox-offer-custom"
          @click="startEdit('custom')"
        >
          {{ t('task.timeTracking.custom') }}
        </ChoiceChip>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import MinutesField from '~/components/ui/MinutesField.vue'
import PropertyValueTrigger from '~/components/ui/PropertyValueTrigger.vue'
import ChoiceChip from '~/components/ui/ChoiceChip.vue'
import TaskPropertyRow from '~/components/task/TaskPropertyRow.vue'
import { formatTaskDuration } from '~/composables/useTaskDetail'
import { TIMEBOX_OFFER_MINUTES } from '~/utils/timeboxOffers'
import { timeboxOffers } from '~/lib/timeTracking'

defineOptions({ name: 'TaskTimeTracking' })

const props = withDefaults(defineProps<{
  /** Time spent in seconds, live while a timer runs (`liveTimeSpent`) */
  spentSeconds: number
  /** The timebox in seconds; null or 0 = none */
  boxSeconds?: number | null
  /** A suggested timebox in minutes (`useTimeboxSuggestion`); 0 or null = none */
  suggestion?: number | null
}>(), { boxSeconds: null, suggestion: null })

const emit = defineEmits<{
  /** The typed total in whole minutes */
  'set-spent': [minutes: number]
  /** A timebox in whole minutes, or null to remove it */
  'set-box': [minutes: number | null]
}>()

const { t } = useI18n()
const questionId = useId()

/** Upper bound of a typed value (about 166 h): a typo must not put an absurd total into the statistics */
const MAX_MINUTES = 9999

/** On a phone the value gets an invisible 44 px hit area (#592): a short value ("0 min", "1 h") is 36 px wide, and padding would move the dotted rule */
const HIT_AREA = 'relative max-md:after:absolute max-md:after:inset-y-0 max-md:after:-inset-x-3 max-md:after:content-[\'\']'

const hasBox = computed(() => (props.boxSeconds ?? 0) > 0)
const spentMinutes = computed(() => (props.spentSeconds > 0 ? Math.max(1, Math.round(props.spentSeconds / 60)) : 0))
const boxMinutes = computed(() => (hasBox.value ? Math.round((props.boxSeconds ?? 0) / 60) : 0))
/** Whole minutes in the sentence and the note (`1 h 15 min`): a running timer's seconds would make it flicker */
const spentText = computed(() => formatTaskDuration(spentMinutes.value * 60))
const boxText = computed(() => formatTaskDuration(props.boxSeconds ?? 0))
const over = computed(() => hasBox.value && props.spentSeconds > (props.boxSeconds ?? 0))
const usedShare = computed(() => (hasBox.value ? Math.min(100, (Math.max(0, props.spentSeconds) / (props.boxSeconds ?? 1)) * 100) : 0))
const overText = computed(() => formatTaskDuration(Math.max(1, spentMinutes.value - boxMinutes.value) * 60))
const offers = computed(() => timeboxOffers(TIMEBOX_OFFER_MINUTES, props.suggestion ?? 0))

type Editing = 'spent' | 'box' | 'custom'
const editing = ref<Editing | null>(null)
const draft = ref<number | string>('')
/** The value the open field started from: an unchanged field writes nothing */
let start: number | null = null

const spentField = ref<{ $el: HTMLElement } | null>(null)
const boxField = ref<{ $el: HTMLElement } | null>(null)
const customField = ref<{ $el: HTMLElement } | null>(null)
const spentButton = ref<{ $el: HTMLElement } | null>(null)
const boxButton = ref<{ $el: HTMLElement } | null>(null)
const customButton = ref<{ $el: HTMLElement } | null>(null)
const FIELDS = { spent: spentField, box: boxField, custom: customField }
const BUTTONS = { spent: spentButton, box: boxButton, custom: customButton }

function startEdit(which: Editing) {
  start = which === 'spent' ? spentMinutes.value : which === 'box' ? boxMinutes.value : null
  draft.value = start ?? ''
  editing.value = which
  void nextTick(() => {
    const input = FIELDS[which].value?.$el?.querySelector?.('input')
    input?.focus()
    input?.select()
  })
}

/** The typed minutes as a whole number in range, or null when the field holds no valid value */
function typedMinutes(): number | null {
  const raw = draft.value
  if (raw === '' || raw === null) return null
  const n = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(n) || n < 0 || n > MAX_MINUTES) return Number.NaN
  return Math.round(n)
}

/** Ends the open edit and saves a valid, changed value. Returns which field was open */
function finish(save: boolean): Editing | null {
  const which = editing.value
  if (!which) return null
  editing.value = null
  if (!save) return which
  const minutes = typedMinutes()
  if (which === 'spent') {
    if (minutes !== null && !Number.isNaN(minutes) && minutes !== start) emit('set-spent', minutes)
  } else if (which === 'box') {
    // Empty or 0 removes the box; anything else invalid keeps it
    if (minutes === null || minutes === 0) emit('set-box', null)
    else if (!Number.isNaN(minutes) && minutes !== start) emit('set-box', minutes)
  } else if (minutes !== null && !Number.isNaN(minutes) && minutes > 0) {
    emit('set-box', minutes)
  }
  start = null
  return which
}

/**
 * Enter and Escape keep the keyboard where it was: the focus goes back to the value (or the chip) the field replaced.
 * A control that went away with the change (the offer once a box is set, the box once it is removed) hands the focus
 * to the timebox value, else to the time spent.
 */
function refocus(which: Editing | null) {
  if (!which) return
  void nextTick(() => {
    const target = BUTTONS[which].value?.$el ?? boxButton.value?.$el ?? spentButton.value?.$el
    target?.focus()
  })
}

/** A chip of the offer: one click sets the box; the offer goes away, so the focus moves to the new value */
function pick(minutes: number) {
  emit('set-box', minutes)
  refocus('box')
}

function commit() {
  refocus(finish(true))
}

function cancel() {
  refocus(finish(false))
}

/** Leaving the field saves it. The blur a removed input still fires after Enter or Escape belongs to the closed edit */
function onBlur(event: FocusEvent) {
  if (!(event.target as HTMLElement).isConnected) return
  finish(true)
}
</script>
