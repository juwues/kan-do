<!--
@component UiCatalogBoardPageDotsOnPage
@description The `/ui` stand-in of BoardPageDots (#1171): the real phone page indicator in a phone-form frame over a skeleton page, visible at every window width, with a caption that it is phone only.
@usage The entry `catalog/navigation/BoardPageDots.catalog.ts` names it (`sample: 'BoardPageDotsOnPage'`); every prop of an example (`page`, `offsetPx`, `live`, `count`) goes on to the indicator
@responsibility
- Render the real BoardPageDots with the props it is given; the component itself is untouched. The app hides it from 768 px (`display: none`) and fixes it to the window's top edge, so on `/ui` it would show nothing at desktop width and sit over the sticky top bar at 390 px
- Frame: a clipped containing block (`contain: paint`, like an overlay stage) on the page background, as wide as a phone and as high as the strip plus two skeleton cards; the dots stand at its top, `position: absolute`, and a rule of higher specificity turns them on whatever the window
- Caption "Phone only" (short, so it fits a tile) at the frame's bottom, so a tile that shows dots at desktop width is not read as a desktop element
- Dev tool only: lives under dev-tools/ui-catalog/samples/, English chrome, semantic tokens, light only
-->
<template>
  <div class="page-dots-frame" data-kd-page-dots-frame>
    <div class="page-dots-frame__cards" aria-hidden="true">
      <span class="page-dots-frame__card" />
      <span class="page-dots-frame__card" />
    </div>
    <BoardPageDots v-bind="props" />
    <p class="page-dots-frame__caption">Phone only</p>
  </div>
</template>

<script setup lang="ts">
import BoardPageDots from '~/components/board/BoardPageDots.vue'

defineOptions({ name: 'UiCatalogBoardPageDotsOnPage' })

/** The indicator's own props, handed on as they are. */
const props = defineProps<{ page: number, offsetPx: number, live: boolean, count?: number }>()
</script>

<style scoped>
.page-dots-frame {
  --page-dots-strip: 1.25rem; /* the board container sets it on a phone (board.css); the frame stands in for that container */
  position: relative;
  isolation: isolate;
  overflow: clip;
  contain: paint; /* a containing block: the dots' `position: fixed` would otherwise resolve against the window */
  width: 20rem; /* a sample list shrink-wraps its items: a percentage would collapse the frame */
  max-width: 100%;
  height: 6.5rem;
  border-radius: var(--radius-lg);
  background: var(--ui-page-bg);
  box-shadow: inset 0 0 0 1px var(--ui-border-accented);
}
/* Higher specificity than the component's own `display: none` from 768 px (and its fixed position): the frame is the phone */
.page-dots-frame :deep(.page-dots) {
  display: flex;
  position: absolute;
}
.page-dots-frame__cards {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 1.5rem 1rem 0;
}
.page-dots-frame__card {
  height: 1.5rem;
  border-radius: var(--radius-lg);
  /* a plain outline, not the skeleton's white pill: the tiles that say "No live sample" use that look, and these only stand for a page */
  box-shadow: inset 0 0 0 1px var(--ui-border-accented);
}
.page-dots-frame__caption {
  position: absolute;
  inset-inline: 0;
  bottom: 0.375rem;
  margin: 0;
  text-align: center;
  font-size: var(--text-xs);
  white-space: nowrap;
  color: var(--ui-text-muted);
}
</style>
