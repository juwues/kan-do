#!/usr/bin/env node
/**
 * UI kit manifest (#64, epic #58): one row per component, derived from the component doc blocks and `catalog/` (#117:
 * never committed, so parallel UI PRs have nothing to conflict on and a clean merge cannot leave it stale).
 * `buildManifest()` is the only source; `npm run ui:find` and the `/ui` page (`__UI_MANIFEST__`, nuxt.config.ts) call it,
 * `npm run ui:manifest` prints it as JSON.
 *
 * Every `components/**\/*.vue` (except `components/prototype/`) opens with an HTML comment whose lines start with a tag:
 * `@component` (name), `@kind`, `@category`, `@description`, `@usage`, `@avoid`, `@responsibility` (a `- ` list) and
 * optional `@accessibility`. A tag's value runs until the next known tag line or the closing `-->`. The doc block is
 * the only source: the manifest has no hand-written field. `@usage` and `@avoid` (and a library entry's `usage`/`avoid`)
 * are doc text (`scripts/doc-text.mjs`, #1188): prose, or `- ` bullets, with code between backticks; the row keeps them
 * in its canonical form (`normalizeDocText`: a paragraph or a bullet per line), every other text on one line.
 *
 * Row: `{ name, path, source, kind, category, tier, area, description, usage, avoid, responsibility, accessibility, variants, states, content, usedBy, usedIn }`,
 * an app row also `api` (its props, emits, v-models and slots, `scripts/component-api.mjs`, #1196). `accessibility` is the
 * `@accessibility` tag as doc text (`''` without one, and on a library row); `responsibility` its `- ` bullets (#1198).
 * A library row also has `usedValues` (the static values the app's templates pass for its matrix axes, `usedValues()`).
 * `tier` (`kit` or `feature`) and `area` are derived (`tierOf`, `areaOf`), never written in a doc block.
 * `source` is `app` (a component of this repo, text from its doc block) or `nuxt-ui` (a library component the catalog
 * (#66) shows; its row comes from `catalog/<category>/<Name>.catalog.ts`, which carries the text). `variants`,
 * `states` and `content` are the names an entry declares (`[]` for a component without an entry): the variant names of an app
 * component, the theme axes (`color`, `variant`, `size`) of a library one, the state labels and the content cases (#1197). App rows come first
 * (sorted by path), then the library rows.
 * `usedBy` counts the files that render the component as a tag (`<Name`, `<kebab-name`, `<LazyName`) or import its file (`.../Name.vue`), split by
 * `components` / `pages` / `layouts` / `app` (app.vue); the component itself and `pages/styleguide.vue` (the dev showcase
 * #65 removes: it is no real use) are not counted. A component mounted by `<component :is>` is not seen. `usedIn` lists
 * the same files by path, sorted (#1194: `/ui` lists them and walks them up to the screens a part lives on).
 *
 * `checkDocBlock` is pure: the missing or unknown tags of one doc block and the issue or PR ids in `@description`, `@usage`
 * and `@avoid` (`docTagIds`, #1189), used by `tests/config/component-conventions.test.ts`.
 */
import { readdirSync, readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { componentApi } from './component-api.mjs'
import { normalizeDocText } from './doc-text.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

export const UI_KINDS = ['primitive', 'component', 'compound', 'block']
export const UI_CATEGORIES = ['input', 'action', 'navigation', 'feedback', 'overlay', 'display', 'layout']
/** A component is kit from this many consumers on (the wrapper rule of DESIGN.md: a shared element earns its place at three call sites). */
export const KIT_MIN_CONSUMERS = 3

const consumers = counts => Object.values(counts).reduce((sum, n) => sum + n, 0)

/**
 * `kit` = what a new screen is built from: every Nuxt UI component, everything under `components/ui/`, and an app
 * component with `KIT_MIN_CONSUMERS` or more consumers. Everything else is a `feature` part: a composition that serves
 * one screen. Derived, never tagged, so a part that gains consumers moves into the kit by itself.
 * @param {{ source: string, path: string, usedBy: Record<string, number> }} row
 * @returns {'kit' | 'feature'}
 */
export function tierOf(row) {
  if (row.source === 'nuxt-ui' || row.path.startsWith('components/ui/')) return 'kit'
  return consumers(row.usedBy) >= KIT_MIN_CONSUMERS ? 'kit' : 'feature'
}

/**
 * The feature area of an app component: its folder under `components/` (`board`, `task`, `settings`, ...), `app` for a
 * file directly in `components/`, `nuxt-ui` for a library component.
 * @param {{ source: string, path: string }} row
 */
export function areaOf(row) {
  if (row.source === 'nuxt-ui') return 'nuxt-ui'
  const parts = row.path.split('/')
  return parts.length > 2 ? parts[1] : 'app'
}
export const REQUIRED_TAGS = ['component', 'kind', 'category', 'description', 'usage', 'avoid']
const TAGS = [...REQUIRED_TAGS, 'responsibility', 'accessibility']
const CATALOG_DIR = 'catalog'
const USAGE_EXCLUDED = new Set(['pages/styleguide.vue'])

/**
 * Splits the leading `<!-- ... -->` doc block of a component into `{ tag: text }` (text trimmed, lines joined by a newline).
 * @param {string} source
 * @returns {Record<string, string> | null}
 */
export function parseDocBlock(source) {
  const match = /^<!--\r?\n([\s\S]*?)\r?\n-->/.exec(source)
  if (!match) return null
  /** @type {Record<string, string>} */
  const tags = {}
  /** @type {string | null} */
  let current = null
  for (const line of match[1].split(/\r?\n/)) {
    const tag = /^@([a-z]+)\b[ \t]*(.*)$/.exec(line)
    if (tag && TAGS.includes(tag[1])) {
      current = tag[1]
      tags[current] = tag[2]
    } else if (current) {
      tags[current] += `\n${line}`
    }
  }
  for (const key of Object.keys(tags)) tags[key] = tags[key].trim()
  return tags
}

/**
 * Problems of one doc block (`[]` when fine): a missing doc block or required tag, an unknown `@kind` or `@category`,
 * an issue or PR id in an id-free tag (`docTagIds`).
 * @param {string} source
 * @returns {string[]}
 */
export function checkDocBlock(source) {
  const tags = parseDocBlock(source)
  if (!tags) return ['no doc block (<!-- @component ... --> at the top of the file)']
  const problems = REQUIRED_TAGS.filter(tag => !tags[tag]).map(tag => `missing @${tag}`)
  if (tags.kind && !UI_KINDS.includes(tags.kind)) problems.push(`@kind "${tags.kind}" is not one of ${UI_KINDS.join(', ')}`)
  if (tags.category && !UI_CATEGORIES.includes(tags.category)) problems.push(`@category "${tags.category}" is not one of ${UI_CATEGORIES.join(', ')}`)
  for (const [tag, ids] of Object.entries(docTagIds(tags))) problems.push(`@${tag} holds an issue or PR id (${ids.join(', ')}); the page and git history carry the history`)
  return problems
}

/** The text tags that stay free of issue and PR ids (#1189); `@responsibility` may keep them, there an id points to the spec behind an invariant. */
export const ID_FREE_TAGS = ['description', 'usage', 'avoid']
const ISSUE_ID = /(?<![\w#&])(?:kd|PR)?#\d+(?!\w)/g

/**
 * The issue or PR ids (`#123`, `kd#45`) in the id-free tags of a doc block or a catalog entry, per tag; a tag without
 * one is left out, so `{}` means clean. A `#` that is no id (`#default`, `#fff`) does not count.
 * @param {Record<string, unknown>} tags
 * @returns {Record<string, string[]>}
 */
export function docTagIds(tags) {
  /** @type {Record<string, string[]>} */
  const found = {}
  for (const tag of ID_FREE_TAGS) {
    const ids = typeof tags[tag] === 'string' ? tags[tag].match(ISSUE_ID) : null
    if (ids) found[tag] = ids
  }
  return found
}

function walk(dir, accept, skipDir = () => false) {
  return readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .flatMap((entry) => {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) return skipDir(entry.name) ? [] : walk(path, accept, skipDir)
      return accept(entry.name) ? [path] : []
    })
}

/**
 * Every component file, relative to the repo root with `/` separators, sorted. `components/prototype/` is skipped.
 * @param {string} [root]
 * @returns {string[]}
 */
export function componentFiles(root = ROOT) {
  return walk(join(root, 'components'), name => name.endsWith('.vue'), name => name === 'prototype')
    .map(path => relative(root, path).split('\\').join('/'))
}

const kebab = name => name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The files that render a component (the rule of `usedBy` in the header), sorted by path. */
function consumerFiles(name, path, sources) {
  const pattern = new RegExp(`<(?:Lazy)?(?:${escapeRegExp(name)}|${escapeRegExp(kebab(name))})(?![A-Za-z0-9-])|/${escapeRegExp(basename(path))}['"]`)
  return sources.filter(([file, source]) => file !== path && !USAGE_EXCLUDED.has(file) && pattern.test(source)).map(([file]) => file).sort()
}

/** The consumer files counted by `components` / `pages` / `layouts` / `app`. */
function countByFolder(files) {
  const counts = { components: 0, pages: 0, layouts: 0, app: 0 }
  for (const file of files) counts[file === 'app.vue' ? 'app' : file.split('/')[0]] += 1
  return counts
}

/**
 * The static values the app's templates pass for the given props (`<UButton size="sm">` gives `{ size: ['sm'] }`),
 * sorted; a prop nothing sets is left out. Bound props (`:size="x"`) are not seen, so this is the floor of what is in use, not the ceiling; `/ui` uses it
 * to show the values the app really uses before the whole theme.
 * @param {string} name
 * @param {Array<[string, string]>} sources
 * @param {string[]} props
 * @returns {Record<string, string[]>}
 */
export function usedValues(name, sources, props) {
  const tag = new RegExp(`<(?:Lazy)?(?:${escapeRegExp(name)}|${escapeRegExp(kebab(name))})(?![A-Za-z0-9-])([^>]*)`, 'g')
  /** @type {Record<string, Set<string>>} */
  const values = {}
  for (const [, source] of sources) {
    for (const match of source.matchAll(tag)) {
      for (const attr of match[1].matchAll(/(?:^|\s)([a-z][a-zA-Z-]*)="([a-z0-9-]+)"/g)) if (props.includes(attr[1])) (values[attr[1]] ??= new Set()).add(attr[2])
    }
  }
  return Object.fromEntries(Object.entries(values).sort(([a], [b]) => a.localeCompare(b)).map(([key, set]) => [key, [...set].sort()]))
}

/**
 * Every catalog entry file (`catalog/<category>/<Name>.catalog.ts`), relative to the repo root, sorted.
 * @param {string} [root]
 * @returns {string[]}
 */
export function catalogFiles(root = ROOT) {
  try {
    return walk(join(root, CATALOG_DIR), name => name.endsWith('.catalog.ts')).map(path => relative(root, path).split('\\').join('/'))
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return []
    throw error
  }
}

/**
 * The parsed entries (`export default` of each entry file). They are plain data with type-only imports, so Node 24
 * loads the `.ts` itself (type stripping); no bundler is needed.
 * @param {string} [root]
 * @returns {Array<{ path: string, entry: any }>}
 */
export function loadCatalogEntries(root = ROOT) {
  const require = createRequire(join(root, 'package.json'))
  return catalogFiles(root).map(path => ({ path, entry: require(join(root, path)).default }))
}

const oneLine = text => text.replace(/\s+/g, ' ').trim()

/**
 * The API of one app component (`componentApi`), or, when its file cannot be read, an empty one with `error`: one odd
 * file must never throw out of `buildManifest`, which would leave `/ui` without any component (#1203 review).
 * @param {string} path
 * @param {string} source
 * @returns {import('./component-api.mjs').ComponentApi}
 */
export function apiOf(path, source) {
  try {
    return componentApi(source)
  } catch (error) {
    return { props: [], emits: [], models: [], slots: [], unresolved: '', error: `${path}: ${error instanceof Error ? error.message : String(error)}` }
  }
}

/**
 * The manifest: the doc-block rows of `components/` (sorted by path), then one row per Nuxt UI entry of `catalog/`.
 * Throws on a doc block `checkDocBlock` rejects, an `@component` that is not the file's name, or a library entry that lacks a required field.
 * @param {string} [root]
 * @returns {Array<{ name: string, path: string, source: string, kind: string, category: string, tier: string, area: string, description: string, usage: string, avoid: string, responsibility: string[], accessibility: string, variants: string[], states: string[], content: string[], usedBy: Record<string, number>, usedIn: string[], api?: import('./component-api.mjs').ComponentApi }>}
 */
export function buildManifest(root = ROOT) {
  const paths = componentFiles(root)
  const sources = [
    ...paths,
    ...walk(join(root, 'pages'), name => name.endsWith('.vue')).map(path => relative(root, path).split('\\').join('/')),
    ...walk(join(root, 'layouts'), name => name.endsWith('.vue')).map(path => relative(root, path).split('\\').join('/')),
    'app.vue',
  ].map(file => [file, readFileSync(join(root, file), 'utf8')])
  // A tag written in a comment (a doc block's `@usage <TaskCard ...>`) is no use.
  const rendered = sources.map(([file, text]) => [file, text.replace(/<!--[\s\S]*?-->/g, '')])
  const source = new Map(sources)
  const usage = (name, path) => {
    const usedIn = consumerFiles(name, path, rendered)
    return { usedBy: countByFolder(usedIn), usedIn }
  }
  const entries = loadCatalogEntries(root)
  const entryOf = name => entries.find(({ entry }) => entry.component === name)?.entry
  /** Names an entry declares: its variants (an app component's, or the theme axes of a library one), its state labels and its content cases (#1197). */
  const declared = (entry) => {
    if (!entry) return { variants: [], states: [], content: [] }
    return {
      variants: entry.matrix ? [...entry.matrix.axes] : (entry.variants ?? []).map(variant => variant.id),
      states: [...new Set((entry.states ?? []).map(state => state.state))],
      content: [...new Set((entry.content ?? []).map(example => example.case))],
    }
  }
  const appRows = paths.map((path) => {
    const problems = checkDocBlock(source.get(path))
    if (problems.length > 0) throw new Error(`${path}: ${problems.join('; ')}`)
    const tags = /** @type {Record<string, string>} */ (parseDocBlock(source.get(path)))
    const name = oneLine(tags.component.split(/\s+/)[0])
    if (path.split('/').pop() !== `${name}.vue`) throw new Error(`${path}: @component "${name}" must equal the file name`)
    return {
      name,
      path,
      source: 'app',
      kind: tags.kind,
      category: tags.category,
      description: oneLine(tags.description),
      usage: normalizeDocText(tags.usage),
      avoid: normalizeDocText(tags.avoid),
      responsibility: (tags.responsibility ?? '')
        .split(/\n(?=- )/)
        .map(oneLine)
        .filter(Boolean)
        .map(item => item.replace(/^- /, '')),
      accessibility: tags.accessibility ? normalizeDocText(tags.accessibility) : '',
      ...declared(entryOf(name)),
      ...usage(name, path),
      api: apiOf(path, source.get(path)),
    }
  })
  const libraryRows = entries
    .filter(({ entry }) => entry.source === 'nuxt-ui')
    .map(({ path, entry }) => {
      const missing = REQUIRED_TAGS.filter(tag => tag !== 'component' && !entry[tag])
      if (missing.length > 0) throw new Error(`${path}: a nuxt-ui entry needs ${missing.join(', ')}`)
      if (!UI_KINDS.includes(entry.kind)) throw new Error(`${path}: kind "${entry.kind}" is not one of ${UI_KINDS.join(', ')}`)
      if (!UI_CATEGORIES.includes(entry.category)) throw new Error(`${path}: category "${entry.category}" is not one of ${UI_CATEGORIES.join(', ')}`)
      const ids = Object.entries(docTagIds(entry)).map(([tag, found]) => `${tag} (${found.join(', ')})`)
      if (ids.length > 0) throw new Error(`${path}: issue or PR ids in ${ids.join(', ')}`)
      return {
        name: entry.component,
        path,
        source: 'nuxt-ui',
        kind: entry.kind,
        category: entry.category,
        description: oneLine(entry.description),
        usage: normalizeDocText(entry.usage),
        avoid: normalizeDocText(entry.avoid),
        responsibility: [],
        accessibility: '',
        ...declared(entry),
        ...usage(entry.component, path),
        usedValues: usedValues(entry.component, rendered, entry.matrix?.axes ?? []),
      }
    })
  return [...appRows, ...libraryRows].map(row => ({ ...row, tier: tierOf(row), area: areaOf(row) }))
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.stdout.write(`${JSON.stringify(buildManifest(), null, 2)}\n`)
}
