// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// #917 (from #393, #398): under `html[data-shell="desktop"]` pressable controls show the arrow through one unlayered block in
// `assets/css/utilities.css`. A rule that sets `cursor: pointer` on an element that block does not name brings the hand back in
// the desktop app and nobody notices until a manual look. This lists every such rule in `assets/css/*.css` and the `<style>`
// blocks, and fails on one that is not judged here. Tailwind's `cursor-pointer` utility (templates, app.config.ts) is covered by
// the block's `.cursor-pointer` entry and needs no check.

const root = resolve(__dirname, '../..')
const read = (file: string) => readFileSync(resolve(root, file), 'utf8')
const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')

/** `file :: selector` of every rule that sets `cursor: pointer` (plain rules, also inside `@layer`/`@media`) */
const sites = (): string[] => {
  const files = execFileSync('git', ['ls-files', 'assets/css/*.css', '*.vue'], { cwd: root, encoding: 'utf8' }).trim().split('\n')
  const found: string[] = []
  for (const file of files) {
    const source = read(file)
    const css = file.endsWith('.vue')
      ? [...source.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1] ?? '').join('\n')
      : source
    for (const rule of stripComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (/cursor:\s*pointer\b/.test(rule[2] ?? '')) found.push(`${file} :: ${(rule[1] ?? '').trim().replace(/\s+/g, ' ')}`)
    }
  }
  return found
}

/** The desktop block's `:is(...)` list of pressable elements, as trimmed entries */
const desktopSelector = (): string[] => {
  const css = stripComments(read('assets/css/utilities.css'))
  const list = css.match(/html\[data-shell="desktop"\] :is\(((?:(?!\):not\()[\s\S])*?)\)\s*:not\(\s*:disabled/)?.[1] ?? ''
  return list.split(/,(?![^[]*\])/).map((entry) => entry.trim()).filter(Boolean)
}

// The control vs non-control judgement. Both lists are a decision a person makes; a new site fails until it is added here.
/** The element is a real control (button, role, link, summary, label): the block's element and role entries already name it */
const CONTROLS: Record<string, string> = {
  'assets/css/main.css :: :is(button, [role=\'button\'], [role=\'tab\'], [role=\'radio\'], [role=\'checkbox\'], [role=\'switch\'], [role=\'menuitem\'], [role=\'option\'], summary, a[href], label[for]):not(:disabled, [aria-disabled=\'true\'])':
    'the base layer\'s own pressable rule: the same list the desktop block repeats',
  'components/board/AddTaskSlot.vue :: .add-task-button': 'a raw <button>',
  'components/board/BoardCapacityEcho.vue :: .capacity-echo': 'a UButton',
  'components/task/TaskStack.vue :: .task-stack__control': 'role="button"',
  'components/ui/SwatchRadioGroup.vue :: .swatch-radio': 'a <button role="radio">',
}
/** The element is not a control by its tag or role (a card, a row): its selector must be an entry of the block's list, by the same text */
const NON_CONTROLS: Record<string, string> = {
  'assets/css/task-detail.css :: .picker-edit-row': '.picker-edit-row',
  'components/statistics/TasksTable.vue :: :deep(tbody tr)': 'tbody tr',
  'components/task/TaskCard.vue :: .task': '.task',
}

describe('desktop arrow cursor (#393)', () => {
  const found = sites()

  it('judges every rule that sets cursor: pointer', () => {
    const judged = new Set([...Object.keys(CONTROLS), ...Object.keys(NON_CONTROLS)])
    const unjudged = found.filter((site) => !judged.has(site))
    // A new class that sets `cursor: pointer`: on a control add it to CONTROLS; on a non-control (card, row) add its selector to
    // the `:is(...)` list of the `html[data-shell="desktop"]` block in assets/css/utilities.css, then to NON_CONTROLS.
    expect(unjudged, 'cursor: pointer outside the desktop selector').toEqual([])
  })

  it('keeps no judgement for a rule that is gone', () => {
    const stale = [...Object.keys(CONTROLS), ...Object.keys(NON_CONTROLS)].filter((site) => !found.includes(site))
    expect(stale).toEqual([])
  })

  it('names every non-control in the desktop block', () => {
    const list = desktopSelector()
    expect(list).toContain('button')
    for (const entry of Object.values(NON_CONTROLS)) expect(list, entry).toContain(entry)
  })
})
