// @vitest-environment node
/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * #949: Notion sub-items as sub tasks. The fetch reads the database's sub-item relation and splits the list by D2;
 * the choice on the mapping (open, no, yes) decides whether the parents get a read-only preview or their checklist,
 * and whether a sub-item page is a task or a row. The sub-item writes go to the page (title, status), to a new page
 * with the parent relation, and to the parent's relation for the order.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

vi.mock('~/composables/useErrorHandler', () => ({
  useErrorHandler: () => ({ handleError: vi.fn() }),
}))

// eslint-disable-next-line import/first -- order-sensitive: mocks must be defined before importing SUT
import { NotionIntegration, resetStatusTypeCache } from '~/integrations/NotionIntegration'
// eslint-disable-next-line import/first -- order-sensitive: mocks must be defined before importing SUT
import { findSubItemRelation, splitSubItems, subItemChoice, subItemRelationNames } from '~/utils/notionSubItems'

const statusMapping = { today: 'Heute', doing: 'Jetzt', waiting: 'Wartet', done: 'Erledigt' }
const makeSut = (subtasks?: string | null) =>
  new NotionIntegration('tkn', 'db1', { title: 'Name', status: 'Status', ...(subtasks === undefined ? {} : { subtasks }) } as any, statusMapping as any, undefined, 'ds-1')

const SCHEMA = {
  Name: { id: 'n', name: 'Name', type: 'title' },
  Status: { id: 's', name: 'Status', type: 'select' },
  'Sub-item': { id: 'si', name: 'Sub-item', type: 'relation', relation: { data_source_id: 'ds-1', type: 'dual_property', dual_property: { synced_property_name: 'Parent item' } } },
  'Parent item': { id: 'pi', name: 'Parent item', type: 'relation', relation: { data_source_id: 'ds-1', type: 'dual_property', dual_property: { synced_property_name: 'Sub-item' } } },
  Projekt: { id: 'pr', name: 'Projekt', type: 'relation', relation: { data_source_id: 'ds-other', type: 'single_property' } },
}

const page = (id: string, status: string, children: string[] = [], parent: string[] = []) => ({
  id,
  last_edited_time: '2026-11-01T10:00:00.000Z',
  properties: {
    Name: { title: [{ plain_text: `T ${id}` }] },
    Status: { select: { name: status } },
    'Sub-item': { type: 'relation', relation: children.map((c) => ({ id: c })) },
    'Parent item': { type: 'relation', relation: parent.map((p) => ({ id: p })) },
  },
})

/**
 * Answers the proxy: the board query, the sub-item query (filtered on the parent relation), the parent lookup (filtered
 * on the sub-item relation, #1073: `parents`, or a 400 with `failParents`), the schema, writes.
 */
const mockProxy = (board: any[], extra: any[] = [], schema: any = SCHEMA, parentRelation: { relation: Array<{ id: string }>, has_more: boolean } = { relation: [], has_more: false }, lookup: { parents?: any[]; failParents?: boolean } = {}) => {
  const queries: any[] = []
  const writes: Array<{ url: string; body: any }> = []
  vi.stubGlobal('fetch', vi.fn((url: string, init?: { method?: string; body?: string }) => {
    const body = init?.body ? JSON.parse(init.body) : {}
    if (url === '/api/notion/query-data-source') {
      queries.push(body)
      if (JSON.stringify(body.filter ?? {}).includes('"property":"Sub-item"')) {
        if (lookup.failParents) return Promise.resolve({ ok: false, status: 400, json: () => Promise.resolve({ code: 'NOTION_API_ERROR', message: 'bad request' }) })
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ results: lookup.parents ?? [] }) })
      }
      const isSubItemQuery = JSON.stringify(body.filter ?? {}).includes('"relation"')
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ results: isSubItemQuery ? extra : board }) })
    }
    if (url.startsWith('/api/notion/data-sources')) return Promise.resolve({ ok: true, json: () => Promise.resolve({ id: 'ds-1', properties: schema }) })
    if (url.startsWith('/api/notion/database')) return Promise.resolve({ ok: true, json: () => Promise.resolve({ id: 'db1', properties: schema }) })
    if (url.startsWith('/api/notion/pages?')) return Promise.resolve({ ok: true, json: () => Promise.resolve({ id: 'parent', properties: { 'Sub-item': { type: 'relation', ...parentRelation } } }) })
    writes.push({ url, body })
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ success: true, pageId: 'new-page', page: { id: 'new-page' } }) })
  }))
  return { queries, writes }
}

beforeEach(() => resetStatusTypeCache())
afterEach(() => vi.unstubAllGlobals())

// A parent on the board with three sub-items: one on the board, one done outside the board's statuses, one whose own
// sub-item (a grandchild) is on the board too. Another board page has a parent outside the board.
const BOARD = [
  page('parent', 'Heute', ['c1', 'c2', 'c3']),
  page('c1', 'Jetzt', ['g1'], ['parent']),
  page('g1', 'Heute', [], ['c1']),
  page('orphan', 'Heute', [], ['outside']),
]
const EXTRA = [page('c2', 'Erledigt', [], ['parent']), page('c3', 'Backlog', [], ['parent']), page('stray', 'Heute', [], ['parent-x'])]

describe('subItemChoice / subItemRelationNames / splitSubItems', () => {
  it('reads absent as open, null as no, a name as yes, anything else as open', () => {
    expect(subItemChoice({})).toEqual({ kind: 'open' })
    expect(subItemChoice({ subtasks: null })).toEqual({ kind: 'no' })
    expect(subItemChoice({ subtasks: 'Sub-item' })).toEqual({ kind: 'yes', relation: 'Sub-item' })
    expect(subItemChoice({ subtasks: '' })).toEqual({ kind: 'open' })
    expect(subItemChoice({ subtasks: 3 as any })).toEqual({ kind: 'open' })
    expect(subItemChoice(null)).toEqual({ kind: 'open' })
  })

  it('offers the sub-item side of a self relation only, never a relation to another database', () => {
    expect(subItemRelationNames(SCHEMA as any, { dataSourceId: 'ds-1', databaseId: 'db1' })).toEqual(['Sub-item'])
    expect(subItemRelationNames(SCHEMA as any, { dataSourceId: 'ds-9', databaseId: 'db9' })).toEqual([])
    expect(subItemRelationNames({ Name: SCHEMA.Name } as any, { dataSourceId: 'ds-1' })).toEqual([])
  })

  it('Notion\'s dependencies ("Blocked by" / "Blocking") are no sub-items: not offered, not found, nothing preselected (#990 review)', () => {
    const dual = (other: string) => ({ type: 'relation', relation: { data_source_id: 'ds-1', type: 'dual_property', dual_property: { synced_property_name: other } } })
    const own = { dataSourceId: 'ds-1', databaseId: 'db1' }
    const dependencies = { Name: SCHEMA.Name, 'Blocked by': dual('Blocking'), Blocking: dual('Blocked by') }
    expect(subItemRelationNames(dependencies as any, own)).toEqual([])
    expect(findSubItemRelation(dependencies as any, own)).toBeNull()
    const german = { Name: SCHEMA.Name, 'Blockiert durch': dual('Blockiert'), Blockiert: dual('Blockiert durch') }
    expect(findSubItemRelation(german as any, own)).toBeNull()
    // Beside the sub-item pair, the dependencies change nothing
    expect(findSubItemRelation({ ...SCHEMA, ...dependencies } as any, own)).toEqual({ subItems: 'Sub-item', parent: 'Parent item' })
    // A self relation with a name of its own is offered in the settings field, but never found by itself (no question, no preselect)
    const renamed = { Name: SCHEMA.Name, Schritte: dual('Gehört zu'), 'Gehört zu': dual('Schritte') }
    expect(subItemRelationNames(renamed as any, own)).toEqual(['Schritte', 'Gehört zu'])
    expect(findSubItemRelation(renamed as any, own)).toBeNull()
    expect(findSubItemRelation({ Name: SCHEMA.Name, Unterelement: dual('Übergeordnetes Element'), 'Übergeordnetes Element': dual('Unterelement') } as any, own))
      .toEqual({ subItems: 'Unterelement', parent: 'Übergeordnetes Element' })
  })

  it('D2: only a top task is a parent; a sub-item of a sub-item and a page with a parent outside stay tasks', () => {
    const split = splitSubItems(new Map([['parent', ['c1', 'c2']], ['c1', ['g1']], ['g1', []], ['orphan', []]]))
    expect([...split.rowsOf.entries()]).toEqual([['parent', ['c1', 'c2']]])
    expect([...split.rowPages]).toEqual(['c1'])
  })
})

describe('fetch', () => {
  it('choice open: the parent gets a preview in the relation order, every page stays a task, the relation is reported', async () => {
    const { queries } = mockProxy(BOARD, EXTRA)
    const sut = makeSut()
    const tasks = await sut.fetchActiveBoardTasks()
    expect(tasks.map((t) => t.id)).toEqual(['parent', 'c1', 'g1', 'orphan'])
    const parent = tasks.find((t) => t.id === 'parent')!
    expect(parent.subtasks).toBeUndefined()
    expect(parent.sourceSubItems).toEqual([
      { id: 'notion_c1', title: 'T c1', done: false, externalId: 'c1' },
      { id: 'notion_c2', title: 'T c2', done: true, externalId: 'c2' },
      { id: 'notion_c3', title: 'T c3', done: false, externalId: 'c3' },
    ])
    // c1's own sub-item stays a task (D2): c1 carries no preview
    expect(tasks.find((t) => t.id === 'c1')!.sourceSubItems).toBeUndefined()
    // The sub-items outside the board come from one query on the parent relation; a page it was not asked for is left out
    expect(queries[1].filter).toEqual({ or: [{ property: 'Parent item', relation: { contains: 'parent' } }] })
    expect(parent.sourceSubItems!.map((r) => r.externalId)).not.toContain('stray')
    expect(sut.subItemRelationFound).toBe('Sub-item')
  })

  it('choice yes: the parent gets its rows, a sub-item page on the board is no task, a grandchild stays one', async () => {
    mockProxy(BOARD, EXTRA)
    const tasks = await makeSut('Sub-item').fetchActiveBoardTasks()
    expect(tasks.map((t) => t.id)).toEqual(['parent', 'g1', 'orphan'])
    expect(tasks[0]!.subtasks!.map((r) => [r.externalId, r.done])).toEqual([['c1', false], ['c2', true], ['c3', false]])
    expect(tasks[0]!.sourceSubItems).toBeUndefined()
  })

  it('choice no: the preview is still read (the settings list the cards a later yes takes off), no rows', async () => {
    mockProxy(BOARD, EXTRA)
    const tasks = await makeSut(null).fetchActiveBoardTasks()
    expect(tasks).toHaveLength(4)
    expect(tasks[0]!.subtasks).toBeUndefined()
    expect(tasks[0]!.sourceSubItems).toHaveLength(3)
  })

  it('a list without any relation property reads no schema while the choice is open', async () => {
    mockProxy([{ id: 'a', properties: { Name: { title: [{ plain_text: 'a' }] }, Status: { select: { name: 'Heute' } } } }])
    const sut = makeSut()
    await sut.fetchActiveBoardTasks()
    const reads = (fetch as any).mock.calls.filter(([url]: [string]) => url.startsWith('/api/notion/data-sources'))
    // the status type detection reads it once; the sub-items add none
    expect(reads.length).toBeLessThanOrEqual(1)
    expect(sut.subItemRelationFound).toBeUndefined()
  })

  it('a database without the relation: no preview, no extra query, nothing found', async () => {
    const { queries } = mockProxy(BOARD, EXTRA, { Name: SCHEMA.Name, Status: SCHEMA.Status })
    const sut = makeSut()
    const tasks = await sut.fetchActiveBoardTasks()
    expect(tasks.every((t) => t.sourceSubItems === undefined)).toBe(true)
    expect(queries).toHaveLength(1)
    expect(sut.subItemRelationFound).toBeNull()
  })

  it('choice open or no: every self relation\'s rows on the board are reported, by the split a yes applies (#1061)', async () => {
    // A second self relation not named like Notion's sub-items: `Schritte` lists g1 under orphan and c1 under parent
    const schema = {
      ...SCHEMA,
      Schritte: { id: 'st', name: 'Schritte', type: 'relation', relation: { data_source_id: 'ds-1', type: 'dual_property', dual_property: { synced_property_name: 'Teil von' } } },
      'Teil von': { id: 'tv', name: 'Teil von', type: 'relation', relation: { data_source_id: 'ds-1', type: 'dual_property', dual_property: { synced_property_name: 'Schritte' } } },
    }
    const withSteps = (entry: any, steps: string[]) => ({ ...entry, properties: { ...entry.properties, Schritte: { type: 'relation', relation: steps.map((id) => ({ id })) } } })
    const board = [withSteps(BOARD[0], []), withSteps(BOARD[1], []), withSteps(BOARD[2], []), withSteps(BOARD[3], ['g1'])]
    for (const choice of [undefined, null]) {
      mockProxy(board, EXTRA, schema)
      const sut = makeSut(choice)
      await sut.fetchActiveBoardTasks()
      expect(sut.subItemRelationFound).toBe('Sub-item')
      expect(sut.subItemRowsByRelation).toEqual({ 'Sub-item': ['c1'], Schritte: ['g1'], 'Teil von': [] })
    }
    // A yes reads only its own relation: nothing to report
    mockProxy(board, EXTRA, schema)
    const yes = makeSut('Sub-item')
    await yes.fetchActiveBoardTasks()
    expect(yes.subItemRowsByRelation).toBeUndefined()
  })

  it('the mapped relation gone from Notion rejects as not configured (repair state), nothing merges', async () => {
    mockProxy(BOARD, EXTRA, { Name: SCHEMA.Name, Status: SCHEMA.Status })
    await expect(makeSut('Sub-item').fetchActiveBoardTasks()).rejects.toMatchObject({ name: 'SourceNotConfiguredError' })
  })
})

// #1073: a sub-item whose parent is a kan-do page off the board (the archive status, a "not planned" status past the
// cap) is no card under a yes; one whose parent is in a status kan-do does not map stays one (#949 D2, #1061).
describe('fetch: sub-items of a parent off the board (#1073)', () => {
  const heldMapping = { ...statusMapping, archive: 'Archiv', notPlanned: ['Irgendwann'] }
  const makeHeldSut = (subtasks: string | null | undefined) =>
    new NotionIntegration('tkn', 'db1', { title: 'Name', status: 'Status', ...(subtasks === undefined ? {} : { subtasks }) } as any, heldMapping as any, undefined, 'ds-1')
  const lookups = (queries: any[]) => queries.filter((q) => JSON.stringify(q.filter ?? {}).includes('"property":"Sub-item"'))
  const ORPHANS = [page('a1', 'Heute', [], ['arch']), page('a2', 'Jetzt', [], ['arch']), page('n1', 'Wartet', [], ['held']), page('b1', 'Heute', [], ['backlog']), page('top', 'Heute')]
  const PARENTS = [page('arch', 'Archiv', ['a1', 'a2']), page('held', 'Irgendwann', ['n1']), page('backlog', 'Backlog', ['b1'])]

  it('a parent in the archive or a "not planned" status takes its sub-items off the board; an unmapped status keeps them as cards', async () => {
    const { queries, writes } = mockProxy(ORPHANS, [], SCHEMA, undefined, { parents: PARENTS })
    const tasks = await makeHeldSut('Sub-item').fetchActiveBoardTasks()
    expect(tasks.map((t) => t.id)).toEqual(['b1', 'top'])
    // One lookup on the sub-item relation for the pages whose parent is not on the board; nothing is written
    expect(lookups(queries).map((q) => q.filter)).toEqual([{ or: ['a1', 'a2', 'n1', 'b1'].map((id) => ({ property: 'Sub-item', relation: { contains: id } })) }])
    expect(writes).toEqual([])
  })

  it('the parent is matched by the sub-item\'s own parent relation: a parent whose relation Notion cuts (more than 25) still counts', async () => {
    mockProxy([page('a1', 'Heute', [], ['arch'])], [], SCHEMA, undefined, { parents: [page('arch', 'Archiv', [])] })
    expect(await makeHeldSut('Sub-item').fetchActiveBoardTasks()).toEqual([])
  })

  it('a page in the lookup\'s answer that is not the sub-item\'s parent takes nothing off the board', async () => {
    // The stub ignores filters: it answers with pages nobody asked for, even ones listing the sub-item
    const board = [page('a1', 'Heute', [], ['elsewhere']), page('top', 'Heute', [], [])]
    mockProxy(board, [], SCHEMA, undefined, { parents: [page('arch', 'Archiv', ['a1']), page('other', 'Archiv', ['a1'])] })
    expect((await makeHeldSut('Sub-item').fetchActiveBoardTasks()).map((t) => t.id)).toEqual(['a1', 'top'])
  })

  it('a parent on the board keeps the rule as it was: its sub-items are rows, a grandchild stays a card, no lookup', async () => {
    const { queries } = mockProxy(BOARD.slice(0, 3), EXTRA, SCHEMA, undefined, { parents: PARENTS })
    const tasks = await makeHeldSut('Sub-item').fetchActiveBoardTasks()
    expect(tasks.map((t) => t.id)).toEqual(['parent', 'g1'])
    expect(lookups(queries)).toEqual([])
  })

  it('archived, then back on the board: the sub-items are rows again, never cards', async () => {
    mockProxy([page('a1', 'Heute', [], ['arch'])], [], SCHEMA, undefined, { parents: [page('arch', 'Archiv', ['a1'])] })
    const sut = makeHeldSut('Sub-item')
    expect(await sut.fetchActiveBoardTasks()).toEqual([])
    mockProxy([page('arch', 'Heute', ['a1']), page('a1', 'Heute', [], ['arch'])], [], SCHEMA, undefined, { parents: [] })
    const back = await sut.fetchActiveBoardTasks()
    expect(back.map((t) => t.id)).toEqual(['arch'])
    expect(back[0]!.subtasks!.map((r) => r.externalId)).toEqual(['a1'])
  })

  it('an off-board page owns no rows: its own sub-item stays a card (#949 D2), and the off-board pages are reported (review #1079)', async () => {
    // arch (archived) > b1 (board) > c1 (board): b1 leaves the board, c1 is a sub-item of a sub-item and stays a card
    const board = [page('b1', 'Heute', ['c1'], ['arch']), page('c1', 'Heute', [], ['b1']), page('top', 'Heute')]
    mockProxy(board, [], SCHEMA, undefined, { parents: [page('arch', 'Archiv', ['b1'])] })
    const sut = makeHeldSut('Sub-item')
    const tasks = await sut.fetchActiveBoardTasks()
    expect(tasks.map((t) => t.id)).toEqual(['c1', 'top'])
    expect(tasks.every((t) => t.subtasks === undefined)).toBe(true)
    expect(sut.subItemsOffBoard).toEqual(['b1'])
  })

  it('nothing off the board: the list reports none', async () => {
    mockProxy(ORPHANS, [], SCHEMA, undefined, { parents: [] })
    const sut = makeHeldSut('Sub-item')
    await sut.fetchActiveBoardTasks()
    expect(sut.subItemsOffBoard).toEqual([])
  })

  it('more than 100 candidates: one lookup per 100', async () => {
    const many = Array.from({ length: 101 }, (_, i) => page(`o${i}`, 'Heute', [], ['arch']))
    const { queries } = mockProxy(many, [], SCHEMA, undefined, { parents: [page('arch', 'Archiv', [])] })
    expect(await makeHeldSut('Sub-item').fetchActiveBoardTasks()).toEqual([])
    expect(lookups(queries).map((q) => q.filter.or.length)).toEqual([100, 1])
  })

  it('a failed lookup rejects the fetch (no partial list merges)', async () => {
    mockProxy(ORPHANS, [], SCHEMA, undefined, { failParents: true })
    await expect(makeHeldSut('Sub-item').fetchActiveBoardTasks()).rejects.toBeTruthy()
  })

  it('choice open or no: no lookup, every page stays a task (#949 D4)', async () => {
    for (const choice of [undefined, null]) {
      const { queries } = mockProxy(ORPHANS, [], SCHEMA, undefined, { parents: PARENTS })
      const tasks = await makeHeldSut(choice).fetchActiveBoardTasks()
      expect(tasks.map((t) => t.id)).toEqual(['a1', 'a2', 'n1', 'b1', 'top'])
      expect(lookups(queries)).toEqual([])
    }
  })

  it('a relation without a parent side cannot name a parent: no lookup, the pages stay cards', async () => {
    const schema = { ...SCHEMA, 'Sub-item': { ...SCHEMA['Sub-item'], relation: { data_source_id: 'ds-1', type: 'dual_property', dual_property: {} } } }
    const { queries } = mockProxy(ORPHANS, [], schema, undefined, { parents: PARENTS })
    expect((await makeHeldSut('Sub-item').fetchActiveBoardTasks()).map((t) => t.id)).toEqual(['a1', 'a2', 'n1', 'b1', 'top'])
    expect(lookups(queries)).toEqual([])
  })
})

describe('sub-item writes', () => {
  it('an add creates a page with title, the mapped Offen status and the parent relation', async () => {
    const { writes } = mockProxy([])
    const id = await makeSut('Sub-item').createSubItem('parent', 'Neu')
    expect(id).toBe('new-page')
    const create = writes.find((w) => w.url === '/api/notion/create-task')!
    expect(create.body.properties).toEqual({
      Name: { title: [{ text: { content: 'Neu' } }] },
      Status: { select: { name: 'Heute' } },
      'Parent item': { relation: [{ id: 'parent' }] },
    })
  })

  it('a tick writes the mapped Erledigt status, an untick the mapped Offen status, a rename the title', async () => {
    const { writes } = mockProxy([])
    const sut = makeSut('Sub-item')
    await sut.updateSubItem('c1', { done: true })
    await sut.updateSubItem('c1', { done: false })
    await sut.updateSubItem('c1', { title: 'Anders' })
    expect(writes.map((w) => w.body.properties)).toEqual([
      { Status: { select: { name: 'Erledigt' } } },
      { Status: { select: { name: 'Heute' } } },
      { Name: { title: [{ text: { content: 'Anders' } }] } },
    ])
  })

  it('the order is one write of the parent relation; the sub-items kan-do does not hold keep their link at the end; more than Notion returns is not written (D8)', async () => {
    const { writes } = mockProxy([], [], SCHEMA, { relation: [{ id: 'c1' }, { id: 'c2' }, { id: 'c3' }, { id: 'c26' }], has_more: false })
    const sut = makeSut('Sub-item')
    // kan-do holds c3 and c1 (c2 was deleted, c26 is the 26th sub-item a fetch never returned): nothing is unlinked
    await sut.orderSubItems('parent', ['c3', 'c1'])
    expect(writes).toHaveLength(1)
    expect(writes[0]!.body).toMatchObject({ pageId: 'parent', properties: { 'Sub-item': { relation: [{ id: 'c3' }, { id: 'c1' }, { id: 'c2' }, { id: 'c26' }] } } })
  })

  it('a parent whose relation Notion cuts (has_more) gets no order write (D8, #990 review)', async () => {
    const { writes } = mockProxy([], [], SCHEMA, { relation: Array.from({ length: 25 }, (_, i) => ({ id: `p${i}` })), has_more: true })
    await makeSut('Sub-item').orderSubItems('parent', ['p1', 'p0'])
    expect(writes).toHaveLength(0)
  })

  it('a write without a yes rejects as not configured', async () => {
    mockProxy([])
    await expect(makeSut().createSubItem('parent', 'Neu')).rejects.toMatchObject({ name: 'SourceNotConfiguredError' })
  })
})

describe('findLandedSubItem (#1058)', () => {
  const SINCE = Date.parse('2026-12-04T10:00:00.000Z')
  const landed = (id: string, title: string, createdAt: string, parent = 'parent') =>
    ({ ...page(id, 'Heute', [], [parent]), created_time: createdAt, properties: { ...page(id, 'Heute', [], [parent]).properties, Name: { title: [{ plain_text: title }] } } })

  it('asks for a sub-item of the parent with the title, created since the doubtful create less the clock slack, oldest first', async () => {
    const { queries } = mockProxy([], [])
    expect(await makeSut('Sub-item').findLandedSubItem('parent', 'Kartons', SINCE)).toBeNull()
    const lookup = queries.at(-1)
    expect(lookup.filter).toEqual({
      and: [
        { property: 'Parent item', relation: { contains: 'parent' } },
        { property: 'Name', title: { equals: 'Kartons' } },
        { timestamp: 'created_time', created_time: { on_or_after: new Date(SINCE - 5 * 60 * 1000).toISOString() } },
      ],
    })
    expect(lookup.sorts).toEqual([{ timestamp: 'created_time', direction: 'ascending' }])
  })

  it('returns the oldest match, never a claimed one, another title, an older page or another parent\'s sub-item', async () => {
    mockProxy([], [
      landed('later', 'Kartons', '2026-12-04T10:00:30.000Z'),
      landed('claimed', 'Kartons', '2026-12-04T10:00:01.000Z'),
      landed('first', 'Kartons', '2026-12-04T10:00:10.000Z'),
      landed('other-title', 'Umzug', '2026-12-04T10:00:00.000Z'),
      landed('too-old', 'Kartons', '2026-12-04T09:00:00.000Z'),
      landed('other-parent', 'Kartons', '2026-12-04T10:00:00.000Z', 'parent-x'),
    ])
    expect(await makeSut('Sub-item').findLandedSubItem('parent', 'Kartons', SINCE, new Set(['claimed']))).toBe('first')
  })

  it('without a yes the lookup rejects as not configured (nothing is created then)', async () => {
    mockProxy([])
    await expect(makeSut().findLandedSubItem('parent', 'Kartons', SINCE)).rejects.toMatchObject({ name: 'SourceNotConfiguredError' })
  })
})
