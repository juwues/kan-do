<!--
@component UiCatalogDocText
@description The text of a doc-block tag on `/ui` (#1188): `@usage` or `@avoid` as paragraphs and bullet lists, text between backticks as inline code.
@usage <UiCatalogDocText :text="row.usage" /> in the Usage part of `ComponentCard.vue`
@responsibility
- Render the format of `scripts/doc-text.mjs` (`docTextBlocks`, `codeRuns`), the one the rule `.claude/rules/ui-patterns.md` "Doc block" documents; never parse it a second way
- Inline code is monospace on the canvas fill (`--fill-on-canvas`, one step darker than the paper it sits on), so code reads as code and prose stays sans; it breaks at a space first and inside a word only when a line cannot hold it (`wrap-anywhere`), so a long tag never widens the page
- A bullet that is all code (a whole tag) is one code block on the fill, not an inline run broken over lines (design gate, #1188)
- Bullets are a real list (`ul`/`li`), so a screen reader counts them
- Chrome of the dev tool: English, light only
-->
<template>
  <div class="space-y-2 text-sm text-default">
    <template v-for="(block, index) in blocks" :key="index">
      <ul v-if="block.kind === 'list'" class="list-disc space-y-1 pl-5 marker:text-muted">
        <li v-for="(item, itemIndex) in block.items" :key="itemIndex" class="wrap-break-word">
          <!-- a bullet that is all code (a whole tag) is one block, not a fill broken over several lines -->
          <code v-if="isCode(item)" :class="CODE_BLOCK">{{ codeRuns(item)[0]!.text }}</code>
          <template v-for="(run, runIndex) in codeRuns(item)" v-else :key="runIndex">
            <code v-if="run.code" :class="CODE">{{ run.text }}</code><template v-else>{{ run.text }}</template>
          </template>
        </li>
      </ul>
      <p v-else class="wrap-break-word">
        <template v-for="(run, runIndex) in codeRuns(block.text)" :key="runIndex">
          <code v-if="run.code" :class="CODE">{{ run.text }}</code><template v-else>{{ run.text }}</template>
        </template>
      </p>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { codeRuns, docTextBlocks } from '../../scripts/doc-text.mjs'

defineOptions({ name: 'UiCatalogDocText' })

const props = defineProps<{ text: string }>()

const CODE = 'box-decoration-clone rounded-sm bg-(--fill-on-canvas) px-1 py-px font-mono text-xs wrap-anywhere text-highlighted'
const CODE_BLOCK = 'block w-fit max-w-full rounded-md bg-(--fill-on-canvas) px-2 py-1 font-mono text-xs/5 wrap-anywhere text-highlighted'
const blocks = computed(() => docTextBlocks(props.text))
/** A bullet that is one code run and nothing else. */
const isCode = (item: string) => {
  const runs = codeRuns(item)
  return runs.length === 1 && runs[0]!.code
}
</script>
