<!--
@component UiCatalogAppNavOnPage
@description Stand-in of AppNav on `/ui` (#1165): the real app bar in a frame of its own over a skeleton page, so the bar's `position: sticky` (desktop) and `position: fixed` (phone) resolve against the frame, not the window.
@usage Named as `sample: 'AppNavOnPage'` by the AppNav entry (with `host: 'board'`, `hostWide` and `inertActions`); the example's fixture (`appNavFixture.ts`) provides the route and the rest
@responsibility
- Frame: a clipped containing block (`contain: paint`, like an overlay stage) on the page background, as high as a window crop; the bar stands at its top on desktop (in the flow, not sticky: a frame that is not a scroll container would let the page scroll move it) and at its bottom on a phone, where the app's own CSS fixes it
- The form follows the window, not the frame (the app bar's media queries, an accepted trade-off like the stages'): the phone form shows at a 390 px window
- Dev only: lives under dev-tools/ui-catalog/, imported through the catalog engine only
-->
<template>
  <div class="app-nav-frame" :class="{ 'is-desktop-bar': !isPhone }" data-kd-app-nav-frame>
    <UiCatalogSkeleton kind="page" bare :desktop="!isPhone" />
    <AppNav />
  </div>
</template>

<script setup lang="ts">
import { useMediaQuery } from '@vueuse/core'
import AppNav from '~/components/nav/AppNav.vue'
import { BREAKPOINT_QUERIES } from '~/lib/breakpoints'
import UiCatalogSkeleton from '../Skeleton.vue'

defineOptions({ name: 'UiCatalogAppNavOnPage' })

const isPhone = useMediaQuery(BREAKPOINT_QUERIES.phone)
</script>

<style scoped>
.app-nav-frame {
  position: relative;
  isolation: isolate;
  overflow: clip;
  contain: paint; /* a containing block: the phone bar's `position: fixed` resolves against the frame */
  width: 52rem; /* a sample list shrink-wraps its items: a percentage would collapse the frame to its content */
  max-width: 100%;
  height: 26rem;
  border-radius: var(--radius-lg);
  box-shadow: inset 0 0 0 1px var(--ui-border-accented);
}
/* The desktop bar sticks to the top of its scroll container; the frame is none, so the page's scroll would move it down the frame */
.app-nav-frame.is-desktop-bar :deep(.app-nav) {
  position: relative;
}
</style>
