/**
 * Validation of a catalog entry (#66) against the manifest, used by tests/devtools/ui-catalog/entries.test.ts. Pure: it
 * returns the problems as text, so the test can also prove that a bad entry is caught.
 */
import { CATALOG_CONTENT, CATALOG_DEMO_TASKS, CATALOG_GROUNDS, CATALOG_SCENES, CATALOG_OPENS, CATALOG_STAGES, CATALOG_STATES, type CatalogEntry } from '~/catalog/types'
import { entryExamples, isI18nRef, type ManifestRow } from './catalogModel'

/** Every i18n key an entry refers to (slots and props, nested). */
export function referencedKeys(entry: CatalogEntry): string[] {
  const keys: string[] = []
  const visit = (value: unknown) => {
    if (isI18nRef(value)) keys.push(value.$t)
    else if (Array.isArray(value)) value.forEach(visit)
    else if (value && typeof value === 'object') Object.values(value).forEach(visit)
  }
  visit(entry.matrix)
  for (const example of entryExamples(entry)) visit([example.props, example.slot, example.slots, example.actions])
  return keys
}

/** What is wrong with the entry stored at `path` (`catalog/<category>/<Name>.catalog.ts`): `[]` when it is fine. */
export function entryProblems(path: string, entry: CatalogEntry, manifest: ManifestRow[], locales: Record<string, Set<string>> = {}, fixtureNames?: string[], sampleNames?: string[]): string[] {
  const problems: string[] = []
  const row = manifest.find(r => r.name === entry.component)
  const [, folder, file] = /^catalog\/([^/]+)\/([^/]+)$/.exec(path) ?? []
  if (!row) problems.push(`${entry.component} has no manifest row`)
  if (file !== `${entry.component}.catalog.ts`) problems.push(`the file must be named ${entry.component}.catalog.ts`)
  if (row && folder !== row.category) problems.push(`the folder must be catalog/${row.category}/ (the category of its manifest row), not ${folder}`)
  if (row && row.source !== entry.source) problems.push(`source "${entry.source}" differs from the manifest row's "${row.source}"`)
  if (entry.source === 'nuxt-ui' && !entry.theme && !entry.sampleNote) problems.push('a nuxt-ui entry names its theme (only a provider without a theme, such as UApp, says why it has none in `sampleNote`)')
  if (entry.matrix && !entry.theme) problems.push('a matrix needs the theme it reads its axes from')
  if (entry.matrix && entry.matrix.axes.length === 0) problems.push('a matrix needs at least one axis')
  if (entry.source === 'app' && (entry.description || entry.usage || entry.avoid || entry.kind || entry.category)) {
    problems.push('an app entry takes description, usage, avoid, kind and category from the doc block; do not type them again')
  }
  const hasSamples = Boolean(entry.matrix) || entryExamples(entry).length > 0
  if (!hasSamples && !entry.sampleNote) problems.push('an entry without samples says why in `sampleNote`')
  if (hasSamples && entry.sampleNote) problems.push('`sampleNote` is set but the entry has samples')
  for (const example of entryExamples(entry)) {
    if (example.trigger && example.slot === undefined) problems.push(`example "${example.id}" is a trigger but has no slot (nothing would render)`)
  }
  if (entry.host && entry.source !== 'app') problems.push('`host` is for an app component; a Nuxt UI component renders bare')
  for (const example of entryExamples(entry)) {
    if (example.demoTasks && !entry.host) problems.push(`example "${example.id}" sets demoTasks but the entry has no host`)
    if (example.demoTasks && !(CATALOG_DEMO_TASKS as readonly string[]).includes(example.demoTasks)) problems.push(`example "${example.id}": unknown demoTasks "${example.demoTasks}"`)
  }
  for (const example of entryExamples(entry)) {
    if (example.fixture && fixtureNames && !fixtureNames.includes(example.fixture)) problems.push(`example "${example.id}": no fixture "${example.fixture}" (dev-tools/ui-catalog/fixtures/${example.fixture}.ts)`)
  }
  for (const example of entryExamples(entry)) {
    if (example.scene && !(CATALOG_SCENES as readonly string[]).includes(example.scene)) problems.push(`example "${example.id}": unknown scene "${example.scene}" (${CATALOG_SCENES.join(', ')})`)
    if (example.scene && !example.fixture) problems.push(`example "${example.id}": a scene takes its card from a fixture (\`{ task, layer }\`)`)
    if (example.scene && entry.host !== 'board') problems.push(`example "${example.id}": a scene draws a TaskCard, which reads the stores: the entry needs \`host: 'board'\``)
    if (example.replay && entry.host !== 'board') problems.push(`example "${example.id}": Replay mounts the board host again; the entry needs \`host: 'board'\``)
    if (example.scene && entry.stage) problems.push(`example "${example.id}": a scene and a stage do not combine`)
  }

  if (entry.sample && entry.source !== 'app') problems.push('`sample` is a stand-in for an app component; a Nuxt UI component renders bare')
  if (entry.sample && !hasSamples) problems.push('`sample` renders examples; the entry has none')
  if (entry.sample && sampleNames && !sampleNames.includes(entry.sample)) problems.push(`no stand-in "${entry.sample}" (dev-tools/ui-catalog/samples/${entry.sample}.vue)`)
  problems.push(...stageProblems(entry, hasSamples))
  if (entry.screen && !entry.screen.startsWith('/')) problems.push('`screen` is a route of the app and starts with "/"')
  for (const name of entry.alternatives) {
    if (!manifest.some(r => r.name === name)) problems.push(`alternative ${name} has no manifest row`)
  }
  const ids = entryExamples(entry).map(example => example.id)
  for (const id of new Set(ids.filter((id, index) => ids.indexOf(id) !== index))) problems.push(`example id "${id}" is used twice`)
  // a state is how it reacts, a content case what goes into it (#1197): each in its own list and part of the sheet
  for (const example of entry.states) {
    if ((CATALOG_CONTENT as readonly string[]).includes(example.state)) problems.push(`"${example.state}" is a content case: move example "${example.id}" to \`content\` as \`case: '${example.state}'\``)
    else if (!(CATALOG_STATES as readonly string[]).includes(example.state)) problems.push(`unknown state "${example.state}" (${CATALOG_STATES.join(', ')})`)
  }
  for (const example of entry.content ?? []) {
    if ((CATALOG_STATES as readonly string[]).includes(example.case)) problems.push(`"${example.case}" is a state: move example "${example.id}" to \`states\` as \`state: '${example.case}'\``)
    else if (!(CATALOG_CONTENT as readonly string[]).includes(example.case)) problems.push(`unknown content case "${example.case}" (${CATALOG_CONTENT.join(', ')})`)
  }
  for (const [locale, keys] of Object.entries(locales)) {
    for (const key of referencedKeys(entry)) if (!keys.has(key)) problems.push(`i18n key ${key} is missing in ${locale}`)
  }
  return problems
}

/** The overlay stage (#1154): `stage` needs named examples, `ground` and `at` belong to a menu stage, the stage-only fields to an entry with `stage`. */
function stageProblems(entry: CatalogEntry, hasSamples: boolean): string[] {
  const problems: string[] = []
  const examples = entryExamples(entry)
  if (entry.stage && !(CATALOG_STAGES as readonly string[]).includes(entry.stage)) problems.push(`unknown stage "${entry.stage}" (${CATALOG_STAGES.join(', ')})`)
  if (entry.stage && !hasSamples) problems.push('`stage` shows examples open: an entry with a stage has samples (else it keeps a `sampleNote` and no stage)')
  if (entry.stage && entry.matrix) problems.push('`stage` opens named examples; it cannot be combined with a matrix')
  if (entry.opens && !entry.stage) problems.push('`opens` says how a stage opens its overlay; the entry has no `stage`')
  if (entry.opens && !(CATALOG_OPENS as readonly string[]).includes(entry.opens)) problems.push(`unknown opens "${entry.opens}" (${CATALOG_OPENS.join(', ')})`)
  for (const example of examples) {
    if (example.ground && entry.stage !== 'menu') problems.push(`example "${example.id}": \`ground\` is the skeleton under a menu; the entry has no menu stage`)
    if (example.ground && !(CATALOG_GROUNDS as readonly string[]).includes(example.ground)) problems.push(`example "${example.id}": unknown ground "${example.ground}" (${CATALOG_GROUNDS.join(', ')})`)
    if (example.at && entry.opens !== 'contextmenu') problems.push(`example "${example.id}": \`at\` places a context menu; the entry does not open by contextmenu`)
    if ((example.slots || example.actions) && !entry.stage) problems.push(`example "${example.id}": \`slots\` and \`actions\` fill an overlay on a stage; the entry has no \`stage\``)
    if (example.scrollEnd && entry.stage !== 'window') problems.push(`example "${example.id}": \`scrollEnd\` scrolls the body of a dialog; the entry has no window stage`)
    if (example.open && entry.stage) problems.push(`example "${example.id}": a stage opens its overlay itself; drop \`open\``)
    if (example.trigger && entry.stage) problems.push(`example "${example.id}": on a stage the trigger is the skeleton ground; drop \`trigger\``)
  }
  return problems
}

/**
 * Kit components that lack an entry: the kit is what a screen is built from, so each of its members shows its variants
 * and states on `/ui`. A feature part may have an entry (when it renders from fixtures) but does not need one: its
 * manifest row already carries the texts, and its look is reviewed on the screen it serves.
 */
export function missingEntries(manifest: ManifestRow[], entries: CatalogEntry[]): string[] {
  return manifest
    .filter(row => row.tier === 'kit' && !entries.some(entry => entry.component === row.name))
    .map(row => row.name)
}
