// @vitest-environment node
/** `--drop-rules` and the API call counts of the webview-perf harness (#1160). */
import { describe, expect, it, vi } from 'vitest'
import { dropRules } from '../../scripts/webview-perf/dropRules.mjs'
import { dragSummary, dropRulesError, plan, topApi, warnNoRulesDropped } from '../../scripts/webview-perf/plan.mjs'

/** A CSSOM stand-in: a list of rules with `deleteRule`, a rule has a `selectorText` or nested `cssRules` (a group) */
const group = (...rules: unknown[]) => {
  const list = {
    cssRules: rules as { selectorText?: string, cssRules?: unknown }[],
    deleteRule(i: number) { list.cssRules.splice(i, 1) },
  }
  return list
}
const style = (selectorText: string) => ({ selectorText })
const selectors = (container: { cssRules: { selectorText?: string }[] }) => container.cssRules.map(r => r.selectorText)

describe('dropRules (--drop-rules, #1160)', () => {
  it('deletes the matching rules of every sheet, nested groups and CSS nesting included, and counts them', () => {
    const media = group(style('.task:has(.chip)'), style('.keep-in-media'))
    const nested = { selectorText: '.card', ...group(style('&:has(.x)'), style('.inner')) }
    const sheet = group(style('.task:has(.a)'), style('.plain'), { cssRules: media.cssRules, deleteRule: media.deleteRule }, nested, style('.chip-slot:has(.b)'))
    const adopted = group(style('.x:has(.y)'))
    const result = dropRules({ styleSheets: [sheet], adoptedStyleSheets: [adopted] }, ':has\\(')
    expect(result.count).toBe(5)
    expect(result.skippedSheets).toBe(0)
    expect(result.samples).toContain('.task:has(.a)')
    expect(selectors(sheet)).toEqual(['.plain', undefined, '.card'])
    expect(selectors(media)).toEqual(['.keep-in-media'])
    expect(selectors(adopted)).toEqual([])
  })

  it('visits a sheet from the end, so a deleted rule never makes it skip its neighbour', () => {
    const sheet = group(style('.a:has(x)'), style('.a:has(y)'), style('.a:has(z)'))
    expect(dropRules({ styleSheets: [sheet] }, 'has').count).toBe(3)
    expect(sheet.cssRules).toHaveLength(0)
  })

  it('matches nothing without deleting anything and says so with a count of 0', () => {
    const sheet = group(style('.a'), style('.b'))
    expect(dropRules({ styleSheets: [sheet] }, 'nomatch')).toEqual({ count: 0, samples: [], skippedSheets: 0 })
    expect(selectors(sheet)).toEqual(['.a', '.b'])
  })

  it('skips a sheet the page may not read and counts it, the next sheet still runs', () => {
    const blocked = { get cssRules(): never { throw new DOMException('cross-origin', 'SecurityError') } }
    const sheet = group(style('.a:has(b)'))
    expect(dropRules({ styleSheets: [blocked, sheet] }, 'has')).toMatchObject({ count: 1, skippedSheets: 1 })
  })

  it('keeps ten samples at most', () => {
    const sheet = group(...Array.from({ length: 14 }, (_, i) => style(`.r${i}`)))
    const result = dropRules({ styleSheets: [sheet] }, '^\\.r')
    expect(result.count).toBe(14)
    expect(result.samples).toHaveLength(10)
  })

  it('also visits a sheet loaded through @import', () => {
    const imported = group(style('.a:has(b)'), style('.keep'))
    const sheet = group({ styleSheet: imported }, style('.top'))
    expect(dropRules({ styleSheets: [sheet] }, 'has').count).toBe(1)
    expect(selectors(imported)).toEqual(['.keep'])
    const blocked = { styleSheet: { get cssRules(): never { throw new DOMException('x', 'SecurityError') } } }
    expect(dropRules({ styleSheets: [group(blocked)] }, 'has').skippedSheets).toBe(1)
  })

  it('is self-contained: its source runs without the module around it (the server serves toString())', () => {
    const copy = new Function(`return (${dropRules.toString()})`)() as typeof dropRules
    expect(copy({ styleSheets: [group(style('.a:has(b)'))] }, 'has').count).toBe(1)
  })
})

describe('topApi (call counts, #1160)', () => {
  const frames = [
    { api: { getAnimations: 10, matches: 1 }, apiCalls: { getAnimations: 40, matches: 8 } },
    { api: { getAnimations: 14, matches: 3 }, apiCalls: { getAnimations: 60, matches: 4 } },
  ]
  it('prints the time and the mean calls per frame, costliest first', () => {
    expect(topApi(frames)).toBe('getAnimations 12 ×50, matches 2 ×6')
  })
  it('prints the time alone for a frame without call counts (an older report)', () => {
    expect(topApi([{ api: { getAnimations: 6 } }, { api: { getAnimations: 8 } }])).toBe('getAnimations 7')
  })
  it('reaches the split summary of dragSummary', () => {
    const run = { split: true, dispatch: [1], frames: frames.map((f, i) => ({ ts: i * 16, busy: 5, js: 4, forced: 0, forcedCalls: 0, ...f })) }
    expect(dragSummary([run], 16.7)?.all?.topApi).toBe('getAnimations 12 ×50, matches 2 ×6')
  })
})

describe('plan and warnNoRulesDropped', () => {
  it('carries dropRules into the plan only when given, label untouched', () => {
    expect(plan({ label: 'x', quick: true })).not.toHaveProperty('dropRules')
    expect(plan({ label: 'x-drop', quick: true, dropRules: ':has\\(' })).toMatchObject({ label: 'x-drop', dropRules: ':has\\(' })
  })
  it('refuses a regex that does not compile before any page loads', () => {
    expect(dropRulesError(':has\\(')).toBeNull()
    expect(dropRulesError(':has(')).toMatch(/^--drop-rules :has\(: .*Invalid regular expression/)
  })
  it('warns on a regex that dropped nothing, or whose drop never ran, and stays quiet without the flag', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    warnNoRulesDropped({ droppedRules: { count: 0, samples: [], skippedSheets: 2 } }, 'x')
    warnNoRulesDropped({}, 'x')
    warnNoRulesDropped({}, undefined)
    warnNoRulesDropped({ droppedRules: { count: 3, samples: ['.a'], skippedSheets: 0 } }, 'x')
    expect(warn).toHaveBeenCalledTimes(2)
    expect(warn.mock.calls[0]![0]).toMatch(/matched NO style rule/)
    expect(log).toHaveBeenCalledTimes(1)
    warn.mockRestore()
    log.mockRestore()
  })
})
