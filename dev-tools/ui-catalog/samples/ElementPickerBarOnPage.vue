<!--
@component UiCatalogElementPickerBarOnPage
@description Stand-in of ElementPickerBar on `/ui` (#1165): the picker's hint bar and outline over the skeleton page of a window stage, from a picker fixture, with the first skeleton card as the candidate (or none).
@usage Named as `sample: 'ElementPickerBarOnPage'` by the ElementPickerBar entry; the examples' `candidate` prop picks the state
@responsibility
- Provide the picker fixture (`elementPickerFixture.ts`) to the real ElementPickerBar below it: the app's picker is never read, no listener reaches the page
- The candidate's box is the skeleton card of its own stage (`data-kd-stage-candidate`) in the stage's coordinates, read on every frame the bar polls, so the outline follows a resized stage and the 390 px choice
- Take the crosshair cursor off <html> again: the real bar sets `kando-picking` while it is active, which on `/ui` would turn the whole page into a pointer-to-pick surface
- Dev only: lives under dev-tools/ui-catalog/, imported through the catalog engine only
-->
<template>
  <div ref="root" class="contents">
    <ElementPickerBar />
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import ElementPickerBar from '~/components/feedback/ElementPickerBar.vue'
import { createFixtureCandidate, provideElementPickerFixture } from '../elementPickerFixture'

defineOptions({ name: 'UiCatalogElementPickerBarOnPage' })

const props = withDefaults(defineProps<{
  /** The pointer has found an element: the outline and its chip. False: the hint bar alone. */
  candidate?: boolean
}>(), { candidate: true })

const root = ref<HTMLElement | null>(null)

/** The skeleton card's box inside the stage frame (the bar's `position: fixed` resolves against it). */
function boxOfCard() {
  const stage = root.value?.closest<HTMLElement>('[data-kd-stage]')
  const card = stage?.querySelector<HTMLElement>('[data-kd-stage-candidate]')
  if (!stage || !card) return null
  const [frame, rect] = [stage.getBoundingClientRect(), card.getBoundingClientRect()]
  return { top: rect.top - frame.top, left: rect.left - frame.left, width: rect.width, height: rect.height }
}

provideElementPickerFixture(props.candidate ? createFixtureCandidate('TaskCard', boxOfCard) : null)

onMounted(() => document.documentElement.classList.remove('kando-picking'))
</script>
