<!--
@component UiCatalogSampleCode
@description The "Code" disclosure under a sample on a component's `/ui` page: the Vue tag the sample renders, generated from its entry, with a Copy button.
@usage
- `<UiCatalogSampleCode :label="`${row.name} disabled`" :code="() => sampleCode(entry.component, example, context)" />`
@responsibility
- A native `details`, closed on load (#1205), like Behaviour on the same page (#1198); the code is generated and rendered only once opened, so a page of many samples pays nothing for it. Its summary is quieter than Behaviour's (xs, muted, regular) on purpose: it repeats under every sample
- A long tag breaks one attribute per line, a long object or array prop one item per line (`sampleCode.ts`); a matrix lists one line per cell
- The code is a focusable, labelled region in monospace that scrolls in its own box (sideways for a long line, down past a fixed height for a long matrix list), so the page never scrolls sideways
- Copy writes the code to the clipboard and says "Copied" for 2 s, or "Copy failed" when the browser refuses; a polite status repeats it for screen readers
- Outside the sample wrapper (`data-kd-sample`), so the style fingerprint never sees it
- Chrome of the dev tool: English, light only, semantic tokens
-->
<template>
  <details class="group max-w-full min-w-0" data-kd-sample-code @toggle="onToggle">
    <summary class="inline-flex min-h-6 cursor-pointer list-none items-center gap-1 rounded-sm text-xs text-muted underline underline-offset-2 outline-none hover:text-default focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
      Code<span class="sr-only"> of {{ label }}</span>
      <UIcon name="i-lucide-chevron-down" class="size-4 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
    </summary>
    <div v-if="open" class="mt-1 overflow-hidden rounded-md bg-(--fill-on-canvas)">
      <div class="flex items-center justify-between gap-2 pt-1 pr-1 pl-3">
        <span class="text-xs text-muted">Vue template</span>
        <UButton color="neutral" variant="ghost" :icon="copyState === 'copied' ? 'i-lucide-check' : 'i-lucide-copy'" :label="COPY_LABELS[copyState]" @click="copy" />
        <span class="sr-only" role="status">{{ copyState === 'idle' ? '' : COPY_LABELS[copyState] }}</span>
      </div>
      <pre
        role="region"
        :aria-label="`${label} code`"
        tabindex="0"
        class="max-h-80 overflow-auto px-3 pb-3 font-mono text-xs/5 text-highlighted outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
        data-kd-code
      ><code>{{ text }}</code></pre>
    </div>
  </details>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'

defineOptions({ name: 'UiCatalogSampleCode' })

const props = defineProps<{
  /** Names the sample for screen readers: "<Component> <example>". */
  label: string
  /** Builds the code; called only once the disclosure is open. */
  code: () => string
}>()

const open = ref(false)
function onToggle(event: Event) {
  open.value = (event.target as HTMLDetailsElement).open
}
const text = computed(() => (open.value ? props.code() : ''))

const COPY_LABELS = { idle: 'Copy', copied: 'Copied', failed: 'Copy failed' } as const
const copyState = ref<keyof typeof COPY_LABELS>('idle')
let reset: ReturnType<typeof setTimeout> | undefined
async function copy() {
  try {
    await navigator.clipboard.writeText(text.value)
    copyState.value = 'copied'
  }
  catch {
    copyState.value = 'failed'
  }
  clearTimeout(reset)
  reset = setTimeout(() => { copyState.value = 'idle' }, 2000)
}
onBeforeUnmount(() => clearTimeout(reset))
</script>
