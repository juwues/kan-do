<!--
@component PropertyValueTrigger
@kind primitive
@category input
@description The text-style trigger of a free value in the task sheet's label and value rows: body text with a faint dotted rule. It opens the date popover or applies a value (a timebox preset or suggestion).
@usage
- `<PropertyValueTrigger tone="value" class="-ms-2" inset @click="open">{{ text }}</PropertyValueTrigger>`
- `tone`: `value` (a set value), `empty` (nothing set yet), `action` (a quiet text action such as a suggestion), `picked` (the preset that is set; pass `aria-pressed`)
- `inset` adds the horizontal padding the sheet's rows use
- Only inside `TaskPropertyRow`, which gives it the label/value pair
@avoid
- Not a button look for actions (`UButton`), not the choice of one answer of a question (`ChoiceChip`)
- Not for a value that opens a list (`TaskPropertySelect`), and not for editing text in place (`InlineEditable`)
@responsibility
- Render one native `<button type="button">` with the `task-property-value` rule (global CSS `assets/css/task-detail.css`: faint dotted rule at rest on every pointer, darker on hover and focus, focus ring; disabled: the base layer's 50 % and `not-allowed`, no hover answer)
- One field height (`--field-h`: 36 px, 44 px on a phone), and with `inset` at least 44 px wide on a phone (a two-digit preset is 30 px of text: #592); text-sm; the tone sets the colour, `picked` also the weight and underline
- Attributes (`aria-label`, `aria-pressed`, `data-testid`, `disabled`, handlers) land on the button
-->
<template>
  <button
    type="button"
    class="task-property-value flex h-(--field-h) cursor-pointer items-center rounded-sm text-sm"
    :class="[inset ? 'px-2 max-md:min-w-11 max-md:justify-center' : '', TONE[tone]]"
  >
    <slot />
  </button>
</template>

<script setup lang="ts">
defineOptions({ name: 'PropertyValueTrigger' });

type Tone = 'value' | 'empty' | 'action' | 'picked';

withDefaults(
  defineProps<{
    /** `value` a set value, `empty` nothing set yet, `action` a quiet text action, `picked` the preset that is set */
    tone?: Tone;
    /** The horizontal padding of the sheet's rows (`px-2`) */
    inset?: boolean;
  }>(),
  { tone: 'value', inset: false },
);

const TONE: Record<Tone, string> = {
  value: 'text-default',
  empty: 'text-muted',
  action: 'text-muted hover:text-default',
  picked: 'font-semibold text-highlighted underline underline-offset-4',
};
</script>
