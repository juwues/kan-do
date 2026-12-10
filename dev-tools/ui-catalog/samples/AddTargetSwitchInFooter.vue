<!--
@component UiCatalogAddTargetSwitchInFooter
@description The `/ui` stand-in of AddTargetSwitch (#1164): the real switch on the foot line of a skeleton add sheet, its list open upward into the sheet, as on `/tasks/add` with two or more connected sources.
@usage The entry `catalog/input/AddTargetSwitch.catalog.ts` names it (`sample: 'AddTargetSwitchInFooter'`, menu stage); a fixture provides the sources (`addTargetFixture.ts`), the stage passes `open`
@responsibility
- Render the switch at the foot of a sheet-shaped frame (a hairline above it, room above for the list), so its list opens upward inside the stage as it does in the sheet
- Hand the stage's attributes (`open`) to the switch, which hands them to its picker
- Keep the open list inside the stage: its width is the switch's own (`min-w-64 max-w-xs`) capped by the room right of the trigger (`100cqi`, the stage's width; the list is portalled into the stage), since the stage never shifts a menu against its edge and a phone stage is narrower than the phone's footer (#1164 design gate)
- Its sources, default and choice come from the fixture's `useAddTarget` (never the board's or the route's); a pick never runs (the stage's activation guard)
- Dev tool only: lives under dev-tools/ui-catalog/samples/, English chrome, semantic tokens, light only
-->
<template>
  <div class="flex min-h-60 w-88 max-w-full flex-col justify-end rounded-lg bg-default ring-1 ring-default">
    <div class="border-t border-default px-4 py-3">
      <AddTargetSwitch v-bind="$attrs" :picker-ui="PICKER_UI" />
    </div>
  </div>
</template>

<script setup lang="ts">
import AddTargetSwitch from '~/components/task/AddTargetSwitch.vue'

defineOptions({ name: 'UiCatalogAddTargetSwitchInFooter', inheritAttrs: false })

/** The switch's picker classes with the width capped to the stage (5rem: the frame's inset, the "Save to" label and the gap before the trigger). */
const PICKER_UI = {
  content: 'min-w-[min(16rem,calc(100cqi-5rem))] max-w-[min(20rem,calc(100cqi-5rem))]',
  itemDescription: 'whitespace-normal',
}
</script>
