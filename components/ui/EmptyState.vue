<!--
@component EmptyState
@kind component
@category feedback
@description The empty state of a page or tab panel whose main content is a list that fills with use: a calm line icon, the sentence "Noch keine X." and a subline that says how it fills, or (variant `slot`) one dashed row where the first item lands and is added in place.
@usage
- `<EmptyState icon="i-ph-trash-light" :subline="t('trash.emptyHint')" data-testid="trash-empty-state">{{ t('trash.empty') }}</EmptyState>`
- `<EmptyState variant="slot" :label="t('task.subtasks.add')" @select="openAdd">{{ t('task.subtasks.slot') }}</EmptyState>`, a trailing ghost button goes in the `actions` slot
- Spacing around it, and where the slot row sits on a list's text axis, come from the call site
@avoid
- Not inside a tile, dialog, popover, menu, wizard step or a section among others, and not for a search or filter without a result: those keep the one sentence (`EmptyNote`)
- Never on the task board: empty columns stay blank, and a board without any task has `BoardEmptyState` with the add button
- `variant="slot"` only for a list that fills with use and where the user adds the first item in place (the sub tasks of the task sheet); a page without that in-place add keeps the default variant
- Not for an error (`UAlert`); a chart's empty state shows its own empty outline instead of an icon (`StatsVerdict`, `StatsRhythmBars`)
@responsibility
- Own the layout so every surface looks the same: icon, sentence, subline in one left-aligned stack on the page's reading axis (never centred: the pages are one flat column)
- The graphic is one Phosphor icon in the `light` weight at 40 px (`size-10`), `text-dimmed`: at that size the light stroke matches the 16 px regular icons beside text; it is decorative (`aria-hidden`), never a tile, a fill or a status colour; `-ml-1` takes back the glyph box's own inset so the drawing starts on the text edge
- The sentence is body text (`text-default`, regular weight: a sentence, not a heading); the subline is `text-sm text-muted`, capped at `max-w-md`. Same sizes at 390 and 1280
- The subline says what will appear or how it fills, never restates the sentence; a surface with nothing useful to say passes none
- No action of its own; attributes (testid) land on the root
- `slot` variant: one row, no icon, no centring, no second line. A native button with a dashed outline, a dashed box where a row's checkbox is and the default slot as its visible label (`text-sm text-muted`; hover raises text and border one step; the one focus ring). Its accessible name is the required `label`, the visible text is a hint; it emits `select`. The `actions` slot sits beside the button inside the row (a ghost button, never nested in the slot's button). `focus()` is exposed for the host to take the focus back
-->
<template>
  <div v-if="variant === 'slot'" class="empty-slot">
    <button ref="button" type="button" class="empty-slot__main focus-ring" :aria-label="label" data-testid="empty-state-slot" @click="emit('select')">
      <span class="empty-slot__box" aria-hidden="true" />
      <span class="empty-slot__label"><slot /></span>
    </button>
    <slot name="actions" />
  </div>
  <div v-else class="flex flex-col items-start gap-3">
    <UIcon :name="icon" class="-ml-1 size-10 text-dimmed" aria-hidden="true" />
    <div class="space-y-1">
      <p class="text-default" data-testid="empty-state-sentence"><slot /></p>
      <p v-if="subline" class="max-w-md text-body text-pretty text-muted" data-testid="empty-state-subline">{{ subline }}</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useTemplateRef } from 'vue'

defineOptions({ name: 'EmptyState' });

interface PageProps {
  /** `page` (the default): the icon, the sentence and the subline of a page or tab */
  variant?: 'page'
  /** A Phosphor icon in the light weight (`i-ph-*-light`). */
  icon: `i-ph-${string}`
  /** What will appear here or how it fills; omit when there is nothing useful to say. */
  subline?: string
  label?: never
}

interface SlotProps {
  /** `slot`: the dashed row where the first item of a list lands, the place to add it */
  variant: 'slot'
  /** The slot button's accessible name (the verb: "Teilaufgabe hinzufügen"); the visible text is the default slot's hint */
  label: string
  icon?: never
  subline?: never
}

defineProps<PageProps | SlotProps>();

const emit = defineEmits<{
  /** The slot variant's button was activated (click, Enter, Space) */
  select: []
}>();

const button = useTemplateRef<HTMLButtonElement>('button');
defineExpose({ focus: () => button.value?.focus() });
</script>

<style scoped>
/* The slot row: the dashed outline around the label's field, a dashed box where a row's checkbox is. Its height is the add row's */
.empty-slot {
  display: flex;
  align-items: center;
  gap: var(--empty-slot-gap, 0.5rem); /* the host sets both vars where the row sits on a list's axes */
  min-height: 2.25rem;
}

.empty-slot__main {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 0.5rem;
  min-width: 0;
  min-height: inherit;
  padding-inline: var(--empty-slot-inset, 0.5rem) 0.5rem;
  border: 1px dashed var(--ui-border-accented);
  border-radius: var(--ui-radius);
  color: var(--ui-text-muted);
  font-size: var(--text-sm);
  text-align: start;
}

.empty-slot__box {
  flex-shrink: 0;
  width: 1rem;
  height: 1rem;
  border: 1px dashed var(--ui-border-accented);
  border-radius: var(--radius-sm);
}

.empty-slot__main:hover {
  border-color: var(--ui-text-muted);
  color: var(--ui-text);
}

.empty-slot__main:hover .empty-slot__box {
  border-color: var(--ui-text-muted);
}

@media (--phone), (hover: none) {
  .empty-slot {
    min-height: 2.75rem;
  }
}
</style>
