<!--
@component UiCatalogDocText
@description The text of a doc-block tag on `/ui`: `@usage` or `@avoid` as paragraphs and bullet lists, text between backticks as inline code.
@usage
- `<UiCatalogDocText :text="row.avoid" :names="names" :self="row.name" />` in the Usage part of `ComponentCard.vue`; without `names` nothing links (the Behaviour notes)
@responsibility
- Render the format of `scripts/doc-text.mjs` (`docTextBlocks`, `codeRuns`), the one the rule `.claude/rules/ui-patterns.md` "Doc block" documents; never parse it a second way
- Inline code is monospace on the canvas fill (`--fill-on-canvas`, one step darker than the paper it sits on), so code reads as code and prose stays sans; it breaks at a space first and inside a word only when a line cannot hold it (`wrap-anywhere`), so a long tag never widens the page
- A bullet that is all code (a whole tag) is one code block on the fill, not an inline run broken over lines (design gate, #1188)
- With `names` (the manifest's component names) a component named in the text is a link to its page (`linkRuns`, #1193): CamelCase words and code runs that are exactly a name, never the own name, a one-word name in prose or a mount tag with attributes; a link is at least 24 px high (`min-h-6`, with `-my-0.5` so it never grows its line), like every link of the chrome (`ui-shell.spec.ts` target size)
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
          <template v-for="(run, runIndex) in runsOf(item)" v-else :key="runIndex">
            <NuxtLink v-if="run.link" :to="{ path: '/ui', query: { c: run.link } }" :class="LINK"><code v-if="run.code" :class="CODE">{{ run.text }}</code><template v-else>{{ run.text }}</template></NuxtLink>
            <code v-else-if="run.code" :class="CODE">{{ run.text }}</code><template v-else>{{ run.text }}</template>
          </template>
        </li>
      </ul>
      <p v-else class="wrap-break-word">
        <template v-for="(run, runIndex) in runsOf(block.text)" :key="runIndex">
          <NuxtLink v-if="run.link" :to="{ path: '/ui', query: { c: run.link } }" :class="LINK"><code v-if="run.code" :class="CODE">{{ run.text }}</code><template v-else>{{ run.text }}</template></NuxtLink>
          <code v-else-if="run.code" :class="CODE">{{ run.text }}</code><template v-else>{{ run.text }}</template>
        </template>
      </p>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { codeRuns, docTextBlocks, linkRuns } from '../../scripts/doc-text.mjs'

defineOptions({ name: 'UiCatalogDocText' })

const props = defineProps<{ text: string, names?: ReadonlySet<string>, self?: string }>()

const CODE = 'box-decoration-clone rounded-sm bg-(--fill-on-canvas) px-1 py-px font-mono text-xs wrap-anywhere text-highlighted'
const CODE_BLOCK = 'block w-fit max-w-full rounded-md bg-(--fill-on-canvas) px-2 py-1 font-mono text-xs/5 wrap-anywhere text-highlighted'
const LINK = 'inline-flex min-h-6 -my-0.5 items-center rounded-sm underline underline-offset-2 outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary'
const runsOf = (text: string) => (props.names ? linkRuns(text, props.names, props.self) : codeRuns(text))
const blocks = computed(() => docTextBlocks(props.text))
/** A bullet that is one code run and nothing else. */
const isCode = (item: string) => {
  const runs = codeRuns(item)
  return runs.length === 1 && runs[0]!.code
}
</script>
