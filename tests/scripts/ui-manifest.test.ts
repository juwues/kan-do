// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { KIT_MIN_CONSUMERS, UI_CATEGORIES, UI_KINDS, apiOf, areaOf, buildManifest, catalogFiles, checkDocBlock, docTagIds, loadCatalogEntries, componentFiles, parseDocBlock, tierOf, usedValues } from '../../scripts/ui-manifest.mjs'

const block = (extra = '') => `<!--
@component Demo
@kind primitive
@category display
@description One line
continued
@usage Used in a page
@avoid Not for forms; use Other
@responsibility
- First duty
  that continues
- Second duty${extra}
-->
<template><div /></template>
`

describe('parseDocBlock', () => {
  it('reads tags and joins continuation lines', () => {
    const tags = parseDocBlock(block())!
    expect(tags.component).toBe('Demo')
    expect(tags.kind).toBe('primitive')
    expect(tags.description).toBe('One line\ncontinued')
    expect(tags.responsibility).toBe('- First duty\n  that continues\n- Second duty')
  })

  it('does not take an @-word inside a value for a tag', () => {
    const tags = parseDocBlock('<!--\n@component A\n@description Uses\n@dnd-kit/vue here\n-->')!
    expect(tags.description).toContain('@dnd-kit/vue')
  })

  it('returns null without a leading doc block', () => {
    expect(parseDocBlock('<template />')).toBeNull()
  })
})

describe('checkDocBlock', () => {
  it('accepts a complete block', () => {
    expect(checkDocBlock(block())).toEqual([])
  })

  it('names the missing tags and unknown values', () => {
    const source = block().replace('@kind primitive', '@kind widget').replace('@category display', '@category looks').replace(/@avoid .*\n/, '')
    expect(checkDocBlock(source)).toEqual([
      'missing @avoid',
      expect.stringContaining('@kind "widget"'),
      expect.stringContaining('@category "looks"'),
    ])
  })

  it('rejects an issue or PR id in @description, @usage and @avoid', () => {
    expect(checkDocBlock(block().replace('One line', 'One line (#123)'))).toEqual(['@description holds an issue or PR id (#123); the page and git history carry the history'])
    expect(checkDocBlock(block().replace('Used in a page', 'Used in a page (kd#45)'))).toEqual([expect.stringContaining('@usage holds an issue or PR id (kd#45)')])
    expect(checkDocBlock(block().replace('use Other', 'use Other, PR #9 and #10'))).toEqual([expect.stringContaining('@avoid holds an issue or PR id (#9, #10)')])
  })

  it('leaves ids in @responsibility and a # that is no id alone', () => {
    expect(checkDocBlock(block().replace('First duty', 'First duty (#123, kd#7)'))).toEqual([])
    expect(checkDocBlock(block().replace('Used in a page', 'Used in a page, `#default` slot, `#fff`, `a#1b`'))).toEqual([])
  })
})

describe('docTagIds', () => {
  it('lists the ids per tag for any tag set (pages, dev tools, catalog entries)', () => {
    expect(docTagIds({ description: 'A (#1)', usage: '- `x` kd#22', avoid: 'Not for y', responsibility: '- #3' })).toEqual({ description: ['#1'], usage: ['kd#22'] })
    expect(docTagIds({ description: 'A plain line' })).toEqual({})
  })

  it('finds an id glued to PR, followed by a hyphen, or opening a range', () => {
    expect(docTagIds({ usage: 'see PR#9, #12-follow-up and #1131-#1133' })).toEqual({ usage: ['PR#9', '#12', '#1131', '#1133'] })
    expect(docTagIds({ usage: 'an entity &#123; and a#1 stay' })).toEqual({})
  })
})

describe('tier and area (derived, never tagged)', () => {
  const usedBy = (components: number) => ({ components, pages: 0, layouts: 0, app: 0 })

  it('a Nuxt UI component and everything under components/ui/ is kit', () => {
    expect(tierOf({ source: 'nuxt-ui', path: 'catalog/action/UButton.catalog.ts', usedBy: usedBy(0) })).toBe('kit')
    expect(tierOf({ source: 'app', path: 'components/ui/inline/InlineEditable.vue', usedBy: usedBy(1) })).toBe('kit')
  })

  it('another app component is kit from three consumers on, a feature part below', () => {
    const row = (count: number) => ({ source: 'app', path: 'components/task/TaskCard.vue', usedBy: usedBy(count) })
    expect(KIT_MIN_CONSUMERS).toBe(3)
    expect(tierOf(row(3))).toBe('kit')
    expect(tierOf(row(2))).toBe('feature')
  })

  it('the area is the folder under components/', () => {
    expect(areaOf({ source: 'app', path: 'components/notion/setup/wizard/steps/TokenStep.vue' })).toBe('notion')
    expect(areaOf({ source: 'app', path: 'components/CommandPalette.vue' })).toBe('app')
    expect(areaOf({ source: 'nuxt-ui', path: 'catalog/action/UButton.catalog.ts' })).toBe('nuxt-ui')
  })

  it('the manifest carries both on every row, and the kit stays the small part', () => {
    const manifest = buildManifest() as { tier: string, area: string, name: string }[]
    expect(manifest.every(row => ['kit', 'feature'].includes(row.tier) && row.area)).toBe(true)
    const kit = manifest.filter(row => row.tier === 'kit').map(row => row.name)
    expect(kit).toEqual(expect.arrayContaining(['UButton', 'ListRow', 'TaskCard', 'TopicMark']))
    expect(kit).not.toContain('NewCardFlow')
    expect(kit.length).toBeLessThan(manifest.length / 2)
  })
})

describe('usedValues (kd#127: /ui shows what the app uses first)', () => {
  const sources: [string, string][] = [
    ['a.vue', '<UButton size="sm" color="neutral" :variant="quiet" class="x">A</UButton>\n<UButton\n  size="lg"\n  icon="i-lucide-x"\n/>'],
    ['b.vue', '<LazyUButton size="sm" variant="ghost" /><UButtonGroup size="xl" />'],
  ]

  it('collects the static values of the asked props across tags, multi-line and Lazy included', () => {
    expect(usedValues('UButton', sources, ['color', 'variant', 'size'])).toEqual({ color: ['neutral'], size: ['lg', 'sm'], variant: ['ghost'] })
  })

  it('leaves out bound props, other props and other components', () => {
    expect(usedValues('UButton', sources, ['size'])).toEqual({ size: ['lg', 'sm'] })
    expect(usedValues('UBadge', sources, ['size'])).toEqual({})
  })

  it('the manifest carries it on library rows only', () => {
    const manifest = buildManifest() as { name: string, source: string, usedValues?: Record<string, string[]> }[]
    // No call site sets a UButton size any more (One Height Rule, #424): the row still carries the (empty) map
    expect(manifest.find(row => row.name === 'UButton')!.usedValues).toBeDefined()
    expect(manifest.filter(row => row.source === 'app').every(row => row.usedValues === undefined)).toBe(true)
  })
})

describe('the derived manifest (#117: no committed file)', () => {
  const manifest = buildManifest()

  it('lists every component with a kind and one category from the list', () => {
    expect(manifest.filter((entry: { source: string }) => entry.source === 'app').map((entry: { path: string }) => entry.path)).toEqual(componentFiles())
    for (const entry of manifest) {
      expect(UI_KINDS, entry.path).toContain(entry.kind)
      expect(UI_CATEGORIES, entry.path).toContain(entry.category)
    }
  })

  it('adds one row per Nuxt UI entry of catalog/ after the app rows, with the entry text and the names it declares (#66)', () => {
    const sampleNote = new Set((loadCatalogEntries() as { entry: { component: string, sampleNote?: string } }[]).filter(l => l.entry.sampleNote).map(l => l.entry.component))
    const library = manifest.filter((entry: { source: string }) => entry.source === 'nuxt-ui')
    expect(library.map((entry: { path: string }) => entry.path)).toEqual(catalogFiles().filter(path => library.some((entry: { path: string }) => entry.path === path)))
    expect(manifest.slice(-library.length)).toEqual(library)
    for (const entry of library) {
      expect(entry.description, entry.name).not.toBe('')
      expect(UI_CATEGORIES, entry.name).toContain(entry.category)
      if (!sampleNote.has(entry.name)) expect(entry.variants.length, entry.name).toBeGreaterThan(0)
    }
  })

  it('lists the consumer files by path, the same files usedBy counts (#1194)', () => {
    for (const row of manifest) {
      const total = Object.values(row.usedBy as Record<string, number>).reduce((sum, n) => sum + n, 0)
      expect(row.usedIn, row.name).toHaveLength(total)
      expect([...row.usedIn].sort(), row.name).toEqual(row.usedIn)
      expect(row.usedIn, row.name).not.toContain(row.path)
    }
    expect(manifest.find((row: { name: string }) => row.name === 'TopicEditor')!.usedIn).toContain('components/topic/TopicEditorHost.vue')
  })

  it('carries @accessibility as doc text, empty without the tag and on library rows (#1198)', () => {
    expect(manifest.find((row: { name: string }) => row.name === 'TopicEditor')!.accessibility).toContain('aria-describedby')
    expect(manifest.find((row: { name: string }) => row.name === 'SegmentedChoice')!.accessibility).toBe('')
    expect(manifest.filter((row: { source: string }) => row.source === 'nuxt-ui').every((row: { accessibility: string }) => row.accessibility === '')).toBe(true)
  })

  it('carries the API of every app row and none on library rows (#1196)', () => {
    for (const row of manifest) {
      if (row.source === 'app') expect(row.api, row.name).toEqual(expect.objectContaining({ props: expect.any(Array), emits: expect.any(Array), models: expect.any(Array), slots: expect.any(Array) }))
      else expect(row.api, row.name).toBeUndefined()
    }
    const segmented = manifest.find((row: { name: string }) => row.name === 'SegmentedChoice')
    expect(segmented!.api!.props.map((prop: { name: string }) => prop.name)).toEqual(expect.arrayContaining(['options', 'label']))
  })

  it('an SFC the API reader cannot parse gives its row an api error, never an empty catalog (#1203 review)', () => {
    const row = apiOf('components/Broken.vue', '<template><div /></template>\n<script setup lang="ts">\nconst = (\n</script>\n')
    expect(row.error).toMatch(/.+/)
    expect(row.props).toEqual([])
  })

  it('is deterministic', () => {
    expect(JSON.stringify(buildManifest())).toBe(JSON.stringify(manifest))
  })

  it('is no committed file: a stale copy is what made clean merges of parallel UI PRs fail (#117)', () => {
    expect(existsSync(join(__dirname, '../../docs/design/ui-manifest.json'))).toBe(false)
  })
})
