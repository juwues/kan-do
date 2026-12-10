<!--
@component UiCatalogSkeleton
@description Stand-ins for what sits under an overlay on a `/ui` stage (#1154): a task card, a sheet or column header, a trigger button, a list row, or a whole board page (desktop or phone). Muted bars and white cards only, no text, hidden from assistive tech.
@usage <UiCatalogSkeleton kind="card" /> as the ground of a menu stage (the default slot of the menu, so it anchors there); <UiCatalogSkeleton kind="page" :desktop="false" /> under a window stage's scrim
@responsibility
- Show the shape of the ground, never its content: the overlay is the one real thing on its stage (D1 "1B": the user chose a skeleton under menus over a real card)
- A page's first card is `data-kd-stage-candidate`: the element the element picker's sample outlines (#1165); `bare` leaves the header's room empty for an app bar that brings its own
- Mark the ground `data-kd-stage-ground`; a card's corner button (the touch path of TaskCardContextMenu) is `data-kd-stage-anchor`
- Semantic tokens only (bars `bg-accented`, cards `bg-default` with the cards' resting shadow); light only; `aria-hidden`
-->
<template>
  <div v-if="kind === 'page'" class="absolute inset-0 flex flex-col bg-(--ui-page-bg)" aria-hidden="true">
    <div v-if="bare" class="h-14 shrink-0" />
    <div v-else class="flex h-14 shrink-0 items-center gap-3 border-b border-default px-6">
      <span class="h-2 w-20 rounded-full bg-accented" />
      <span class="ml-auto flex gap-2">
        <span v-for="pill in desktop ? 3 : 2" :key="pill" class="h-6 w-14 rounded-full bg-accented" />
      </span>
    </div>
    <div class="grid flex-1 gap-6" :class="desktop ? 'grid-cols-3 p-6' : 'grid-cols-1 p-4'">
      <div v-for="column in desktop ? 3 : 1" :key="column" class="flex flex-col gap-3">
        <span class="h-2 w-16 rounded-full bg-accented" />
        <div
          v-for="card in CARDS[column - 1]" :key="card"
          class="flex flex-col gap-2 rounded-2xl bg-default p-4 shadow-(--shadow-task)"
          :data-kd-stage-candidate="column === 1 && card === 1 ? '' : undefined"
        >
          <span class="h-2 w-3/4 rounded-full bg-accented" />
          <span class="h-2 w-1/2 rounded-full bg-muted" />
        </div>
      </div>
    </div>
  </div>

  <div v-else-if="kind === 'card'" class="relative flex h-24 w-75 max-w-full flex-col justify-center gap-2 rounded-2xl bg-default p-4 shadow-(--shadow-task)" aria-hidden="true" data-kd-stage-ground>
    <span class="h-2 w-1/3 rounded-full bg-muted" />
    <span class="h-2 w-4/5 rounded-full bg-accented" />
    <span class="h-2 w-2/5 rounded-full bg-muted" />
    <span v-if="corner" class="absolute top-1.5 right-1.5 flex size-7 items-center justify-center gap-0.5 rounded-full bg-accented" data-kd-stage-anchor><span v-for="dot in 3" :key="dot" class="size-1 rounded-full bg-default" /></span>
  </div>

  <div v-else-if="kind === 'header'" class="flex h-8 w-75 max-w-full items-center justify-between gap-3" aria-hidden="true" data-kd-stage-ground>
    <span class="h-2 w-2/5 rounded-full bg-accented" />
    <span class="size-7 rounded-md bg-accented" />
  </div>

  <div v-else-if="kind === 'row'" class="flex h-10 w-75 max-w-full items-center gap-3 rounded-lg bg-default px-3 shadow-(--shadow-task)" aria-hidden="true" data-kd-stage-ground>
    <span class="size-4 rounded-full bg-muted" />
    <span class="h-2 w-1/2 rounded-full bg-accented" />
  </div>

  <span v-else class="inline-flex h-8 w-24 items-center justify-center rounded-md bg-default ring-1 ring-accented ring-inset" aria-hidden="true" data-kd-stage-ground>
    <span class="h-2 w-12 rounded-full bg-accented" />
  </span>
</template>

<script setup lang="ts">
defineOptions({ name: 'UiCatalogSkeleton' })

withDefaults(defineProps<{
  kind: 'page' | 'card' | 'header' | 'trigger' | 'row'
  /** `page`: the desktop board (three columns) or the phone page (one). */
  desktop?: boolean
  /** `card`: show the corner button the touch menu opens from. */
  corner?: boolean
  /** `page`: no header of its own, only room for it: the app bar of a sample sits there (#1165). */
  bare?: boolean
}>(), { desktop: true, corner: false, bare: false })

/** Cards per column of the skeleton page: a full Offen, one in Jetzt, two waiting. */
const CARDS = [4, 1, 2]
</script>
