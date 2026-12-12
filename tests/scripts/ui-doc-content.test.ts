// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { codeRuns, docTextBlocks, linkedNames } from '../../scripts/doc-text.mjs'
import { buildManifest, loadCatalogEntries } from '../../scripts/ui-manifest.mjs'

// The content of the `/ui` developer section (#1193, #1204): a component's Usage opens with its mount line (kit and
// feature tier alike), the mount line is true to the component's API, and Avoid is the one place that says "use X
// instead" (the page links the names in it, the entry's `alternatives` list may not name a component Avoid leaves out).

const rows = buildManifest()
const names = new Set(rows.map(row => row.name))
const entries = loadCatalogEntries()

/** The first bullet or paragraph of a doc text. */
function firstItem(text: string): string {
  const block = docTextBlocks(text)[0]
  return block ? (block.kind === 'list' ? block.items[0]! : block.text) : ''
}

/** The mount tag of the row: the first code run of Usage, when it opens with `<Name`. */
function mountTag(row: { name: string, usage: string }): string | null {
  const run = codeRuns(firstItem(row.usage))[0]
  return run?.code && new RegExp(`<${row.name}[\\s/>]`).test(run.text) ? run.text : null
}

const camel = (name: string) => name.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase())
/** Attributes of a tag that belong to the page, not to the component's API. */
const GLOBAL_ATTRIBUTE = /^(class|style|key|ref|id|is|v-if|v-else|v-else-if|v-for|v-show|v-bind|data-[\w-]+|aria-[\w-]+)$/

/** Native events of the element a component's attributes land on: not part of its API, a mount line may use them. */
const NATIVE_EVENT = /^@(click|dblclick|keydown|keyup|input|change|focus|blur)(\.|$)/
/** Attributes a component passes to an inner element or component, which its own API does not list: name -> what takes them. */
const PASS_THROUGH: Record<string, Record<string, string>> = {
  AppDialog: { 'v-model:open': 'UModal', 'title': 'UModal' },
  MinutesField: { min: 'the `<input>`' },
}

/** The names a mount tag sets on its own element: props, `v-model`s and events, as the API names them. */
function attributes(tag: string, name: string): string[] {
  const open = new RegExp(`<${name}\\b([^>]*?)/?>`).exec(tag)
  if (!open) return []
  const bare = open[1]!.replace(/"[^"]*"|'[^']*'/g, '""')
  return [...bare.matchAll(/(?:^|\s)([:@]?[A-Za-z][\w:.-]*)/g)].map(match => match[1]!.replace(/^[:@]/, match[1]!.startsWith('@') ? '@' : ''))
}

describe('a component\'s Usage opens with its mount line (#1193, #1204)', () => {
  it('finds the kit and the feature parts', () => {
    expect(rows.filter(row => row.tier === 'kit').length).toBeGreaterThan(50)
    expect(rows.filter(row => row.tier === 'feature').length).toBeGreaterThan(100)
  })

  it('opens with a code run that is the tag of the component itself', () => {
    const missing = rows.filter(row => !mountTag(row)).map(row => `${row.name} (${row.path})`)
    expect(missing, `Start @usage (or the entry's \`usage\`) with a bullet that opens with the mount tag in backticks, \`<Name …>\`:\n${missing.join('\n')}`).toEqual([])
  })

  it('names only props, v-models, events and slots the component declares', () => {
    const wrong: string[] = []
    for (const row of rows.filter(candidate => candidate.source === 'app' && candidate.api && !candidate.api.error && !candidate.api.unresolved)) {
      const tag = mountTag(row)
      if (!tag) continue
      const api = row.api!
      const declared = new Set([
        ...api.props.map(prop => prop.name),
        ...api.models.map(model => model.name),
        ...api.emits.map(emit => emit.name),
        ...api.slots.map(slot => slot.name),
      ].flatMap(name => [name, camel(name)]))
      for (const raw of attributes(tag, row.name)) {
        if (GLOBAL_ATTRIBUTE.test(raw) || NATIVE_EVENT.test(raw) || PASS_THROUGH[row.name]?.[raw]) continue
        const event = raw.startsWith('@')
        const [base, arg] = raw.replace(/^@/, '').split('.')[0]!.split(':') as [string, string | undefined]
        const key = event ? camel(arg ? `${base}:${arg}` : base) : base === 'v-model' ? (arg ?? 'modelValue') : camel(base)
        // `@update:model-value` is the event of a declared `v-model`: a mount line may bind the two halves apart
        const modelEvent = event && base === 'update' && !!arg && api.models.some(model => model.name === camel(arg))
        const ok = declared.has(key) || declared.has(camel(raw.replace(/^@/, ''))) || modelEvent
        if (!ok) wrong.push(`${row.name}: \`${raw}\` is not a declared prop, v-model, event or slot`)
      }
    }
    expect(wrong, 'A mount line may only use what the component declares; a native event is allowed, an attribute an inner element takes goes into PASS_THROUGH with its reason:').toEqual([])
  })
})

describe('Avoid and the entry\'s alternatives agree (#1193, #1204)', () => {
  it('an entry names every alternative in Avoid, where the page links it', () => {
    const disagree: string[] = []
    for (const row of rows) {
      const entry = entries.find(candidate => candidate.entry.component === row.name)?.entry
      if (!entry) continue
      const named = linkedNames(row.avoid, names, row.name) as Set<string>
      for (const alternative of entry.alternatives as string[]) {
        if (!named.has(alternative)) disagree.push(`${row.name}: Avoid does not name ${alternative} (add "Not for … (\`${alternative}\`)" or take it out of \`alternatives\` in ${entry.component}.catalog.ts)`)
      }
    }
    expect(disagree).toEqual([])
  })

  it('a text names a component by a name the manifest knows', () => {
    // an alternative must be a manifest row (validateEntry); this keeps a renamed component from silently leaving Avoid
    const unknown = rows.flatMap(row => (entries.find(candidate => candidate.entry.component === row.name)?.entry.alternatives as string[] ?? []).filter(name => !names.has(name)).map(name => `${row.name}: ${name}`))
    expect(unknown).toEqual([])
  })
})
