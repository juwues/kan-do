// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest'
import { buildSeedPlan, isSeedMode, SEED_MODES } from '~/lib/seedScenarios'
import { localSeedStores } from '~/lib/seedBoard'
import { LOCALE_STORAGE_KEY } from '~/utils/localeResolution'

const NOW = new Date('2026-12-03T10:00:00.000Z')
const ids = (blob: any) => blob.tasks.map((task: any) => task.id)
const order = (blob: any) => blob.columns.map((column: any) => column.taskOrder)

describe('buildSeedPlan (#1036: one builder for ?seed= and the Kan-do Next scenarios)', () => {
  it('knows every mode of the seed plugin but the sandbox', () => {
    expect([...SEED_MODES].sort()).toEqual(['clear', 'dayclose', 'demo', 'local', 'mixed', 'newday', 'newday-all', 'newday-back', 'newday-notice', 'notion'])
    expect(isSeedMode('notion-sandbox')).toBe(false)
  })

  it('local is the Local seed board of Kan-do Next, and cleans the trash and topic styles', () => {
    const plan = buildSeedPlan('local', {}, NOW)
    expect(plan.set).toEqual(localSeedStores(NOW))
    expect(plan.remove).toEqual(['trash-store', 'topic-styles'])
  })

  it('every mode but clear keeps the Fokus overlay off unless asked, and passes the intro hints', () => {
    for (const mode of SEED_MODES.filter(m => m !== 'clear')) {
      expect(buildSeedPlan(mode, {}, NOW).set['settings-store']).toEqual({ focusEnabled: false })
    }
    expect(buildSeedPlan('local', { focus: true }, NOW).set['settings-store']).toEqual({ focusEnabled: true })
    expect((buildSeedPlan('local', { hints: 'welcome' }, NOW).set['settings-store'] as any).introHints.on).toBe(true)
    expect((buildSeedPlan('local', { hints: 'steps' }, NOW).set['settings-store'] as any).introHints).toMatchObject({ on: true, ownJetzt: true })
  })

  it('local with subtasks puts checklists on three cards (#940)', () => {
    const tasks = (buildSeedPlan('local', { subtasks: true }, NOW).set['tasks-store'] as any).tasks
    expect(tasks.filter((task: any) => task.subtasks).map((task: any) => [task.id, task.subtasks.length])).toEqual([['seed-open-1', 5], ['seed-progress-1', 3], ['seed-waiting-1', 12]])
  })

  it('dayclose has stale cards with carry-over; alldone leaves nothing open', () => {
    const full = buildSeedPlan('dayclose', {}, NOW).set
    expect(ids(full['tasks-store'])).toContain('dc-open-stale')
    expect(Object.keys((full['tasks-store'] as any).carryOverByTaskId)).toEqual(['dc-open-stale', 'dc-open-oldest', 'dc-waiting-stale'])
    const allDone = buildSeedPlan('dayclose', { allDone: true }, NOW).set
    expect((allDone['tasks-store'] as any).tasks.every((task: any) => task.status === 3)).toBe(true)
    expect((allDone['tasks-store'] as any).carryOverByTaskId).toEqual({})
  })

  it('the new-day modes write the recap marker n+1 days back and their own task sets', () => {
    expect(buildSeedPlan('newday', {}, NOW).set['day-recap-store']).toEqual({ lastShownDay: '2026-12-01', lastNewDay: '2026-12-01' })
    expect(buildSeedPlan('newday', { daysAgo: 3, noMarker: true }, NOW).set['day-recap-store']).toEqual({ lastShownDay: '2026-11-29' })
    expect(ids(buildSeedPlan('newday-all', {}, NOW).set['tasks-store'])).toContain('nd-done-5')
    const back = buildSeedPlan('newday-back', {}, NOW).set
    expect(ids(back['tasks-store'])).toEqual(expect.arrayContaining(['nd-done-1', 'nd-now-1', 'nd-held-1']))
    expect(order(back['board-store']).flat()).not.toContain('nd-held-1') // not planned: not on the board
    expect(ids(buildSeedPlan('newday-notice', {}, NOW).set['tasks-store'])).not.toContain('nd-done-1')
  })

  it('demo writes its topic styles and statistics instead of removing them', () => {
    const plan = buildSeedPlan('demo', {}, NOW)
    expect(plan.set['topic-styles']).toBeDefined()
    expect((plan.set.taskStatistics as any).completionRecords.length).toBeGreaterThan(0)
    expect(plan.remove).toEqual(['trash-store'])
  })

  it('notion and mixed connect the stub database; mixed keeps Notion the default unless asked', () => {
    const notion = buildSeedPlan('notion', {}, NOW).set
    expect((notion.notionConfig as any).config).toMatchObject({ token: 'notion_test_stub', databaseId: 'db-123', dataSourceId: 'ds-123' })
    expect((notion['board-store'] as any).boardConfig.sources).toEqual({ connected: ['notion'], default: 'notion' })
    // `subitems` (#949): a stub session of its own that carries the sub-item flag
    expect((buildSeedPlan('notion', { subItems: true }, NOW).set.notionConfig as any).config.token).toMatch(/^notion_test_stub:subitems:[a-z0-9]+$/)
    const mixed = buildSeedPlan('mixed', {}, NOW).set
    expect(ids(mixed['tasks-store'])).toEqual(['page-1', 'page-2', 'page-3', 'page-4', 'local-open-1', 'local-waiting-1', 'local-done-1'])
    expect((buildSeedPlan('mixed', { defaultLocal: true }, NOW).set['board-store'] as any).boardConfig.sources.default).toBe('local')
  })

  it('clear removes the integration state, trash, topic styles and the UI locale and writes nothing', () => {
    const plan = buildSeedPlan('clear', {}, NOW)
    expect(plan.set).toEqual({})
    expect(plan.remove).toEqual(expect.arrayContaining(['board-store', 'tasks-store', 'notionConfig', 'settings-store', 'linearConfig', 'day-recap-store', 'trash-store', 'topic-styles', LOCALE_STORAGE_KEY]))
  })
})
