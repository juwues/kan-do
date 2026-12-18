// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import collections from '@iconify/collections/collections.json'

// Icons from a collection that is not bundled are fetched from api.iconify.design at runtime, which
// the desktop CSP blocks (ADR 012, #228, #261). Only `lucide` (#1335, Phosphor `ph` before) and our own `kdsource` marks (assets/icons/source, #904) are bundled (`simple-icons` left with the brand logos, #745, #753),
// so this is an allow-list: any other collection fails, whatever its name.
//
// The scan walks the repo instead of a folder list, so a new top-level folder is covered by default.
// `nuxt.config.ts` `icon.clientBundle.scan.globInclude` must name every folder that names an icon: a test below checks it.

const root = resolve(__dirname, '../..')
const BUNDLED = ['lucide', 'kdsource']
// Not app source: dependencies, build output, Rust, tests (their fixtures name foreign icons on purpose),
// docs and assets. Dot directories (.git, .nuxt, .output, .claude, ...) are skipped as well.
const SKIP_DIRS = new Set(['node_modules', 'src-tauri', 'tests', 'docs', 'release-notes', 'public'])

// `i-<collection>-<name>` class strings (also `i-<collection>:<name>`). The lookbehind rejects words
// that merely contain `i-` (`multi-line`, `foo-i-bar`).
const CLASS_ICON = /(?<![\w-])i-([a-z0-9]+(?:-[a-z0-9]+)*)(:[a-z0-9][a-z0-9-]*)?(?![\w:])/g
// `'<collection>:<name>'` icon ids. A bare `'x:y'` is also an event name, a Tailwind variant or a
// storage key, so only strings whose prefix is a real Iconify collection count.
const ICONIFY_COLLECTIONS = new Set(Object.keys(collections))
const ID_ICON = /['"`]([a-z][a-z0-9]*(?:-[a-z0-9]+)*):[a-z0-9][a-z0-9-]*['"`]/g

const isBundled = (collection: string) => BUNDLED.includes(collection)

/** Icon references in `text` whose collection is not bundled. */
export function findUnbundledIcons(text: string): string[] {
  const found: string[] = []
  for (const m of text.matchAll(CLASS_ICON)) {
    const [whole, rest, colonName] = m
    if (colonName) {
      if (!isBundled(rest ?? '')) found.push(whole)
    } else if (!BUNDLED.some(c => (rest ?? '').startsWith(`${c}-`))) {
      // `i-<name>` with a single segment (`i-beam`, `i-18n`) is not a collection-qualified icon
      if ((rest ?? '').includes('-')) found.push(whole)
    }
  }
  for (const m of text.matchAll(ID_ICON)) {
    const collection = m[1] ?? ''
    if (ICONIFY_COLLECTIONS.has(collection) && !isBundled(collection)) found.push(m[0])
  }
  return found
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      return entry.name.startsWith('.') || SKIP_DIRS.has(entry.name) ? [] : sourceFiles(path)
    }
    return /\.(vue|ts)$/.test(entry.name) ? [path] : []
  })
}

describe('icon collections', () => {
  it('source only names icons from the bundled collection (lucide)', () => {
    const offenders: string[] = []
    for (const file of sourceFiles(root)) {
      for (const hit of findUnbundledIcons(readFileSync(file, 'utf8'))) offenders.push(`${file.replace(`${root}/`, '')}: ${hit}`)
    }
    expect(offenders).toEqual([])
  })

  it('is an allow-list: a collection nobody listed (i-solar-home) is caught', () => {
    expect(findUnbundledIcons('<UIcon name="i-solar-home" />')).toEqual(['i-solar-home'])
    expect(findUnbundledIcons('class="i-madeup-collection-icon"')).toEqual(['i-madeup-collection-icon'])
    expect(findUnbundledIcons('<UIcon name="i-ph:house" />')).toEqual(['i-ph:house'])
    expect(findUnbundledIcons('<UIcon name="i-ph-trash" />')).toEqual(['i-ph-trash'])
    expect(findUnbundledIcons("icon: 'ph:play'")).toEqual(["'ph:play'"])
    expect(findUnbundledIcons("icon: 'solar:home'")).toEqual(["'solar:home'"])
  })

  it('accepts the bundled collections', () => {
    expect(findUnbundledIcons('<UIcon name="i-lucide-play" class="i-lucide-square-check" />')).toEqual([])
    expect(findUnbundledIcons('<UIcon name="i-lucide:timer-reset" />')).toEqual([])
    expect(findUnbundledIcons("icon: 'lucide:play'")).toEqual([])
  })

  it('catches the removed simple-icons collection (#753)', () => {
    expect(findUnbundledIcons("icon: 'simple-icons:notion'")).toEqual(["'simple-icons:notion'"])
    expect(findUnbundledIcons('<UIcon name="i-simple-icons-todoist" />')).toEqual(['i-simple-icons-todoist'])
  })

  it('accepts the kdsource marks (#904)', () => {
    expect(findUnbundledIcons('<UIcon name="i-kdsource-notion" />')).toEqual([])
    expect(findUnbundledIcons("icon: 'i-kdsource-todoist'")).toEqual([])
  })

  it('every i-kdsource-<name> used in source has an SVG in assets/icons/source (single-segment prefix, else the class falls back to a remote fetch)', () => {
    const files = new Set(readdirSync(join(root, 'assets/icons/source')).filter(f => f.endsWith('.svg')).map(f => f.replace('.svg', '')))
    const used = new Set<string>()
    for (const file of sourceFiles(root)) {
      for (const m of readFileSync(file, 'utf8').matchAll(/i-kdsource-([a-z-]+)/g)) used.add(m[1]!)
    }
    expect([...used].filter(n => !files.has(n))).toEqual([])
    expect(files).toEqual(new Set(['notion', 'todoist', 'reminders']))
  })

  it('does not trip over words that merely contain "i-"', () => {
    expect(findUnbundledIcons('multi-line foo-i-bar anti-aliased a-i-b')).toEqual([])
    expect(findUnbundledIcons("emit('update:open'); 'sm:max-w-md'; 'app:mounted'; 'hover:bg-elevated'")).toEqual([])
  })

  // A built app draws only the icons the client bundle holds: the scan of `globInclude` decides which, and neither the
  // Cloudflare build nor the desktop app has a server route to fetch a missing one later. A folder that names an icon
  // but is not scanned renders it empty in every build while `npm run dev` serves it (the /ui sidebar icons, dev-tools/).
  it('the client bundle scan (nuxt.config.ts globInclude) covers every folder and root file that names an icon', () => {
    const config = readFileSync(join(root, 'nuxt.config.ts'), 'utf8')
    const globs = [...(config.match(/globInclude:\s*\[([\s\S]*?)\]/)?.[1] ?? '').matchAll(/'([^']+)'/g)].map(m => m[1]!)
    const folders = new Set(globs.flatMap(g => g.match(/^\{([^}]+)\}\//)?.[1]?.split(',') ?? []))
    const rootFiles = new Set(globs.filter(g => !g.includes('/')))
    const names = /i-lucide-|i-kdsource-|['"`]lucide:/
    const unscanned = new Set<string>()
    for (const file of sourceFiles(root)) {
      const rel = file.replace(`${root}/`, '')
      // nuxt.config.ts lists its icons in `clientBundle.icons` itself
      if (rel === 'nuxt.config.ts' || !names.test(readFileSync(file, 'utf8'))) continue
      const top = rel.split('/')[0]!
      if (rel.includes('/') ? !folders.has(top) : !rootFiles.has(rel)) unscanned.add(rel.includes('/') ? `${top}/` : rel)
    }
    expect(folders.size).toBeGreaterThan(0)
    expect([...unscanned].sort()).toEqual([])
  })

  it('walks the repo, so folders outside a hand-kept list are covered', () => {
    const files = sourceFiles(root).map(f => f.replace(`${root}/`, ''))
    for (const expected of ['middleware/todoistOAuth.ts', 'server/utils/notionStub.ts', 'app/router.options.ts', 'nuxt.config.ts', 'app.vue']) {
      expect(files).toContain(expected)
    }
    expect(files.some(f => f.startsWith('node_modules/') || f.startsWith('tests/') || f.startsWith('.nuxt/'))).toBe(false)
  })
})
