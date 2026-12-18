// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { attribute, CODE_LINE_LIMIT, jsBlock, jsLiteral, matrixCode, sampleCode } from '~/dev-tools/ui-catalog/sampleCode'
import { buildCompactMatrix, buildMatrix, themeAxes } from '~/dev-tools/ui-catalog/catalogModel'

describe('attribute (#1205)', () => {
  it('writes a string as is, true bare, everything else bound', () => {
    expect(attribute('color', 'error')).toBe('color="error"')
    expect(attribute('disabled', true)).toBe('disabled')
    expect(attribute('block', false)).toBe(':block="false"')
    expect(attribute('max', 3)).toBe(':max="3"')
    expect(attribute('icon', null)).toBe(':icon="null"')
  })

  it('writes copy by key as a t() call, never the resolved text', () => {
    expect(attribute('aria-label', { $t: 'common.close' })).toBe(':aria-label="t(\'common.close\')"')
  })

  it('binds arrays and objects as JS literals, strings single-quoted, keys bare where they can be', () => {
    expect(attribute('items', ['a', { $t: 'x.y' }, 2])).toBe(':items="[\'a\', t(\'x.y\'), 2]"')
    expect(attribute('ui', { base: 'p-2', 'data-x': true, nested: { list: [] }, empty: {} })).toBe(':ui="{ base: \'p-2\', \'data-x\': true, nested: { list: [] }, empty: {} }"')
  })

  it('escapes what would end the attribute or the string', () => {
    expect(attribute('title', 'say "hi" & go')).toBe('title="say &quot;hi&quot; &amp; go"')
    expect(attribute('items', ['it\'s "x"'])).toBe(':items="[\'it\\\'s &quot;x&quot;\']"')
    expect(jsLiteral('a\\b\nc')).toBe('\'a\\\\b\\nc\'')
  })
})

describe('sampleCode (#1205)', () => {
  it('prints the props in entry order and the slot text as children', () => {
    expect(sampleCode('UButton', { props: { color: 'error', variant: 'soft' }, slot: 'Speichern' })).toBe('<UButton color="error" variant="soft">Speichern</UButton>')
  })

  it('self-closes a tag without slot, and prints copy by key in the slot as an interpolation', () => {
    expect(sampleCode('UButton', { props: { icon: 'i-lucide-x', square: true, 'aria-label': { $t: 'common.close' } } })).toBe('<UButton icon="i-lucide-x" square :aria-label="t(\'common.close\')" />')
    expect(sampleCode('UButton', { props: { disabled: true }, slot: { $t: 'common.save' } })).toBe('<UButton disabled>{{ t(\'common.save\') }}</UButton>')
    expect(sampleCode('EmptyNote', {})).toBe('<EmptyNote />')
  })

  it('escapes slot text that would read as markup or an interpolation', () => {
    expect(sampleCode('X', { slot: 'a < b & {{ c }}' })).toBe('<X>a &lt; b &amp; {&#123; c }}</X>')
  })

  it('breaks a tag longer than the limit one attribute per line', () => {
    const code = sampleCode('UButton', { props: { color: 'neutral', variant: 'ghost', square: true, icon: 'i-lucide-arrow-left', 'aria-label': { $t: 'board.quickAdd.back' } } })
    expect(code).toBe([
      '<UButton',
      '  color="neutral"',
      '  variant="ghost"',
      '  square',
      '  icon="i-lucide-arrow-left"',
      '  :aria-label="t(\'board.quickAdd.back\')"',
      '/>',
    ].join('\n'))
    expect(code.split('\n').every(line => line.length <= CODE_LINE_LIMIT)).toBe(true)
  })

  it('breaks a long object or array prop one item per line, nested ones too, so no line passes the limit', () => {
    const task = { id: 'cat-1', source: 'local', externalId: null, status: 0, title: 'Angebot Müller schreiben', activity: 'Planung', tags: ['Angebote', 'Kunde Müller GmbH & Co. KG', 'Rückruf bis Freitag'] }
    const code = sampleCode('TaskCard', { props: { task, muted: true } })
    expect(code).toBe([
      '<TaskCard',
      '  :task="{',
      '    id: \'cat-1\',',
      '    source: \'local\',',
      '    externalId: null,',
      '    status: 0,',
      '    title: \'Angebot Müller schreiben\',',
      '    activity: \'Planung\',',
      '    tags: [',
      '      \'Angebote\',',
      '      \'Kunde Müller GmbH &amp; Co. KG\',',
      '      \'Rückruf bis Freitag\',',
      '    ],',
      '  }"',
      '  muted',
      '/>',
    ].join('\n'))
    expect(code.split('\n').every(line => line.length <= CODE_LINE_LIMIT)).toBe(true)
    expect(jsBlock({ list: ['a'.repeat(30), 'b'.repeat(30)] }, 30)).toBe(['{', '  list: [', `    '${'a'.repeat(30)}',`, `    '${'b'.repeat(30)}',`, '  ],', '}'].join('\n'))
    // short values and copy keys stay on one line
    expect(jsBlock({ a: 1 }, 20)).toBe('{ a: 1 }')
    expect(jsBlock({ $t: 'a.very.long.key.name' }, 5)).toBe('t(\'a.very.long.key.name\')')
    expect(jsBlock([], 0)).toBe('[]')
  })

  it('puts the children on their own lines when the one-line form is too long but the opening tag fits', () => {
    expect(sampleCode('UButton', { props: { block: true, variant: 'soft', color: 'neutral' }, slot: { $t: 'board.dropToCompleteWithAVeryLongKeyName' } })).toBe([
      '<UButton block variant="soft" color="neutral">',
      '  {{ t(\'board.dropToCompleteWithAVeryLongKeyName\') }}',
      '</UButton>',
    ].join('\n'))
  })

  it('adds open, keeps an open prop the entry sets itself', () => {
    expect(sampleCode('USelect', { open: true, props: { items: ['a'] } })).toBe('<USelect :items="[\'a\']" open />')
    expect(sampleCode('USelect', { open: true, props: { open: false } })).toBe('<USelect :open="false" />')
  })

  it('wraps a trigger slot in the outline button, binds demo tasks and names the fixture', () => {
    expect(sampleCode('UPopover', { trigger: true, slot: 'Öffnen' })).toBe('<UPopover><UButton color="neutral" variant="outline">Öffnen</UButton></UPopover>')
    expect(sampleCode('TaskList', { demoTasks: 'open' }, { host: 'board' })).toBe('<TaskList :tasks="tasks" />')
    expect(sampleCode('TaskCard', { fixture: 'taskCardLong', props: { preview: true } })).toBe([
      '<!-- + fixture dev-tools/ui-catalog/fixtures/taskCardLong.ts: values that are not plain data -->',
      '<TaskCard preview />',
    ].join('\n'))
  })

  it('leaves the slot out in the board host, as the sample renders none there', () => {
    expect(sampleCode('BoardColumn', { slot: 'x' }, { host: 'board' })).toBe('<BoardColumn />')
  })

  it('prints a stage example with its named slots, footer actions and a menu trigger', () => {
    expect(sampleCode('UModal', {
      props: { title: { $t: 'a.title' } },
      slots: { body: { $t: 'a.body' } },
      actions: [{ $t: 'common.cancel' }, 'OK'],
      slot: 'ignored on a stage',
    }, { stage: 'window', opens: 'open' })).toBe([
      '<UModal :title="t(\'a.title\')">',
      '  <template #body>',
      '    <p>{{ t(\'a.body\') }}</p>',
      '  </template>',
      '  <template #footer>',
      '    <UButton color="neutral" variant="soft" :label="t(\'common.cancel\')" />',
      '    <UButton label="OK" />',
      '  </template>',
      '</UModal>',
    ].join('\n'))
    expect(sampleCode('UDropdownMenu', { props: { items: [] } }, { stage: 'menu' })).toBe('<UDropdownMenu :items="[]"><!-- trigger --></UDropdownMenu>')
    expect(sampleCode('CommandPalette', {}, { stage: 'menu', opens: 'mount' })).toBe('<CommandPalette />')
  })
})

describe('matrixCode (#1205)', () => {
  const theme = {
    variants: { color: { primary: '', error: '' }, variant: { solid: '', soft: '' }, size: { md: '', lg: '' } },
    defaultVariants: { color: 'primary', variant: 'solid', size: 'md' },
  }
  const axes = themeAxes(theme, undefined, ['color', 'variant', 'size'])

  it('lists one line per cell in the grid order, the shared props and slot in each, a comment per titled section', () => {
    expect(matrixCode('UButton', buildMatrix(axes, { block: true }), { $t: 'common.save' })).toBe([
      '<!-- size md -->',
      '<UButton block color="primary" variant="solid" size="md">{{ t(\'common.save\') }}</UButton>',
      '<UButton block color="primary" variant="soft" size="md">{{ t(\'common.save\') }}</UButton>',
      '<UButton block color="error" variant="solid" size="md">{{ t(\'common.save\') }}</UButton>',
      '<UButton block color="error" variant="soft" size="md">{{ t(\'common.save\') }}</UButton>',
      '',
      '<!-- size lg -->',
      '<UButton block color="primary" variant="solid" size="lg">{{ t(\'common.save\') }}</UButton>',
      '<UButton block color="primary" variant="soft" size="lg">{{ t(\'common.save\') }}</UButton>',
      '<UButton block color="error" variant="solid" size="lg">{{ t(\'common.save\') }}</UButton>',
      '<UButton block color="error" variant="soft" size="lg">{{ t(\'common.save\') }}</UButton>',
    ].join('\n'))
  })

  it('follows the compact view (In use): the main grid and a strip per further axis', () => {
    const code = matrixCode('UButton', buildCompactMatrix(axes, undefined), 'Speichern')
    expect(code.split('\n').filter(line => line.startsWith('<UButton'))).toHaveLength(5)
    expect(code).toContain('<!-- size, other values -->\n<UButton color="primary" variant="solid" size="lg">Speichern</UButton>')
  })

  it('keeps each cell on one line, however long', () => {
    const long = matrixCode('UButton', buildMatrix(themeAxes(theme, undefined, ['color', 'variant']), { icon: 'i-lucide-rotate-ccw', trailingIcon: 'i-lucide-chevron-down' }), 'Speichern')
    expect(long.split('\n')).toHaveLength(4)
    expect(long.split('\n')[0]!.length).toBeGreaterThan(CODE_LINE_LIMIT)
  })
})
