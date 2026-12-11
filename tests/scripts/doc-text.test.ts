// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { codeRuns, docTextBlocks, docTextLines, normalizeDocText } from '../../scripts/doc-text.mjs'
import { buildManifest } from '../../scripts/ui-manifest.mjs'
import { formatResult } from '../../scripts/ui-find.mjs'

describe('docTextBlocks (#1188)', () => {
  it('reads prose without bullets as one paragraph, its line breaks as spaces', () => {
    expect(docTextBlocks('Every action that is not\na navigation.')).toEqual([{ kind: 'paragraph', text: 'Every action that is not a navigation.' }])
  })

  it('reads `- ` lines as one list', () => {
    expect(docTextBlocks('- first\n- second')).toEqual([{ kind: 'list', items: ['first', 'second'] }])
  })

  it('keeps a lead line before the bullets as its own paragraph', () => {
    expect(docTextBlocks('Use it for:\n- a\n- b')).toEqual([
      { kind: 'paragraph', text: 'Use it for:' },
      { kind: 'list', items: ['a', 'b'] },
    ])
  })

  it('joins an indented line to the bullet above it; an unindented line after the list starts a paragraph', () => {
    expect(docTextBlocks('- a long\n  bullet\n- next\nAfter the list.')).toEqual([
      { kind: 'list', items: ['a long bullet', 'next'] },
      { kind: 'paragraph', text: 'After the list.' },
    ])
  })

  it('splits paragraphs at a blank line and ignores empty input', () => {
    expect(docTextBlocks('One.\n\nTwo.')).toEqual([{ kind: 'paragraph', text: 'One.' }, { kind: 'paragraph', text: 'Two.' }])
    expect(docTextBlocks('')).toEqual([])
    expect(docTextBlocks(undefined)).toEqual([])
  })

  it('does not read a dash inside a sentence as a bullet', () => {
    expect(docTextBlocks('Back - and forward')).toEqual([{ kind: 'paragraph', text: 'Back - and forward' }])
  })
})

describe('codeRuns (#1188)', () => {
  it('splits text at backtick pairs into plain and code runs', () => {
    expect(codeRuns('set `square` and an `aria-label`.')).toEqual([
      { code: false, text: 'set ' },
      { code: true, text: 'square' },
      { code: false, text: ' and an ' },
      { code: true, text: 'aria-label' },
      { code: false, text: '.' },
    ])
  })

  it('keeps an unpaired backtick as text and drops an empty pair', () => {
    expect(codeRuns('a ` b')).toEqual([{ code: false, text: 'a ` b' }])
    expect(codeRuns('a `` b')).toEqual([{ code: false, text: 'a ' }, { code: false, text: ' b' }])
    expect(codeRuns('`<UButton />`')).toEqual([{ code: true, text: '<UButton />' }])
  })
})

describe('the manifest keeps doc text in its canonical form (#1188)', () => {
  it('normalizes to a line per paragraph or bullet and reads back unchanged', () => {
    const text = 'Lead\nmore\n- a\n  wraps\n- b\n\nAfter.'
    expect(normalizeDocText(text)).toBe('Lead more\n\n- a wraps\n- b\n\nAfter.')
    expect(docTextBlocks(normalizeDocText(text))).toEqual(docTextBlocks(text))
  })

  it('a converted doc block and a converted library entry keep their bullets in the manifest row', () => {
    const rows = buildManifest()
    const segmented = rows.find(row => row.name === 'SegmentedChoice')!
    expect(docTextBlocks(segmented.usage)).toEqual([{ kind: 'list', items: expect.arrayContaining(['`label` names the radio group for screen readers']) }])
    const button = rows.find(row => row.name === 'UButton')!
    expect(docTextBlocks(button.avoid)).toEqual([{ kind: 'list', items: ['Not for navigation to a page (NuxtLink, ExternalLink for outside pages)', 'Not for a toggle that stays pressed (UCheckbox, USwitch)'] }])
  })
})

describe('the plain-text form for ui:find (#1188)', () => {
  it('prints a paragraph as one line and each bullet as a `- ` line', () => {
    expect(docTextLines('Lead\n- a\n  more\n- b')).toEqual(['Lead', '- a more', '- b'])
  })

  it('ui:find prints a bulleted usage as indented lines and plain prose on the label line', () => {
    const out = formatResult({ entry: { name: 'Demo', tier: 'kit', kind: 'primitive', category: 'input', source: 'app', path: 'components/ui/Demo.vue', usage: '- `<Demo />`\n- `label` names it', avoid: 'Not for links.', variants: [] }, score: 3 })
    expect(out).toContain('  usage:\n            - `<Demo />`\n            - `label` names it')
    expect(out).toContain('  avoid:    Not for links.')
  })
})
