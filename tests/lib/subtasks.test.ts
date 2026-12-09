// @vitest-environment node
/**
 * #940: the pure parts of sub tasks. The tolerant read of a stored list, pasted text to titles, the progress the card
 * and the tab show, the next write a push sends (`nextSubtaskWrite`) and the merge of a fetched list.
 */
import { describe, it, expect } from 'vitest'
import {
  applySubtaskWrite, isSubtaskList, mergeFetchedSubtasks, nextSubtaskWrite, normalizeSubtasks, parseSubtaskLines,
  sameSubtasks, subtaskProgress, type SubtaskWrite,
} from '~/lib/subtasks'
import { normalizePendingSync, normalizeTasks, sourceCan } from '~/lib/taskSources'
import type { Subtask } from '~/types/task'

const row = (id: string, done = false, externalId?: string, title = `Schritt ${id}`): Subtask =>
  ({ id, title, done, ...(externalId === undefined ? {} : { externalId }) })

describe('normalizeSubtasks: a stored list is read tolerantly', () => {
  it('returns a valid list as the same array, so hydration writes nothing', () => {
    const rows = [row('a'), row('b', true, 'td-b')]
    expect(normalizeSubtasks(rows)).toBe(rows)
  })

  it.each([undefined, null, 'x', 7, {}, []])('reads %j as no sub tasks', (raw) => {
    expect(normalizeSubtasks(raw)).toBeUndefined()
  })

  it('drops rows that are not rows, a repeated id and unknown fields; an empty externalId goes', () => {
    const raw = [
      row('a'), null, 'text', { id: '', title: 'x', done: false }, { id: 'b', title: 7, done: false }, { id: 'c', title: 'C', done: 'yes' },
      { ...row('a'), title: 'again' }, { id: 'd', title: 'D', done: true, externalId: '', extra: 1 },
    ]
    expect(normalizeSubtasks(raw)).toEqual([row('a'), { id: 'd', title: 'D', done: true }])
  })

  it('reads a list of only malformed rows as none', () => {
    expect(normalizeSubtasks([{ id: 1 }, null])).toBeUndefined()
  })
})

describe('normalizeTasks and normalizePendingSync with sub tasks', () => {
  const stored = { id: 'a', source: 'local', externalId: null }

  it('a task stored before the feature (no field) loads unchanged: the same array back', () => {
    const tasks = [stored]
    expect(normalizeTasks(tasks, 'local')).toBe(tasks)
  })

  it('a task with a valid list loads unchanged: the same array back', () => {
    const tasks = [{ ...stored, subtasks: [row('s1'), row('s2', true)] }]
    expect(normalizeTasks(tasks, 'local')).toBe(tasks)
  })

  it('a malformed value reads as no sub tasks, the rest of the task stays', () => {
    const [task] = normalizeTasks([{ ...stored, title: 'A', subtasks: 'oops' }], 'local') as Record<string, unknown>[]
    expect(task).toMatchObject({ id: 'a', title: 'A' })
    expect(task).not.toHaveProperty('subtasks')
  })

  it('keeps the valid rows of a partly malformed list', () => {
    const [task] = normalizeTasks([{ ...stored, subtasks: [row('s1'), { id: 's2' }] }], 'local') as { subtasks?: Subtask[] }[]
    expect(task!.subtasks).toEqual([row('s1')])
  })

  it('a marker keeps its record of what the source holds, an empty one included', () => {
    const marker = { since: 1, attempts: 0, lastError: null, subtasksHeld: [] as Subtask[] }
    expect(normalizePendingSync(marker)).toBe(marker)
    const held = { since: 1, attempts: 0, lastError: null, subtasksHeld: [row('s1', false, 'td-1')] }
    expect(normalizePendingSync(held)).toBe(held)
  })

  it('a marker with a malformed record loses the record only', () => {
    const marker = normalizePendingSync({ since: 1, attempts: 2, lastError: 'x', subtasksHeld: 'oops' })
    expect(marker).toMatchObject({ since: 1, attempts: 2, lastError: 'x' })
    expect(marker).not.toHaveProperty('subtasksHeld')
  })

  it('a marker keeps the request ids of its creates (#952) as they are: no write at hydration', () => {
    const marker = { since: 1, attempts: 1, lastError: 'x', subtasksHeld: [] as Subtask[], subtaskRequests: { s1: 'sub_1_a', s2: 'sub_2_b' } }
    expect(normalizePendingSync(marker)).toBe(marker)
    // a marker from before #952 has none and reads as it is
    const before = { since: 1, attempts: 0, lastError: null, subtasksHeld: [] as Subtask[] }
    expect(normalizePendingSync(before)).toBe(before)
  })

  it('a malformed record of request ids loses the bad entries only; nothing left reads as none', () => {
    const base = { since: 1, attempts: 0, lastError: null }
    expect(normalizePendingSync({ ...base, subtaskRequests: { s1: 'sub_1', s2: 5, '': 'sub_3', s4: '' } })).toEqual({ ...base, subtaskRequests: { s1: 'sub_1' } })
    for (const broken of ['oops', 5, null, [], ['sub_1'], {}, { s1: 7 }]) {
      const read = normalizePendingSync({ ...base, subtaskRequests: broken })
      expect(read).toEqual(base)
      expect(read).not.toHaveProperty('subtaskRequests')
    }
  })
})

describe('the row creates in doubt on a marker (#1058)', () => {
  const base = { since: 1, attempts: 0, lastError: null }

  it('a well-formed record reads as it is (no write at hydration); a marker from before #1058 has none', () => {
    const marker = { ...base, subtasksHeld: [] as Subtask[], subtaskCreatesUncertain: { s1: { since: 5, at: 9, title: 'Kartons' }, s2: { since: 7, title: 'Alt' } } }
    expect(normalizePendingSync(marker)).toBe(marker)
    const before = { ...base, subtasksHeld: [] as Subtask[], subtaskRequests: { s1: 'sub_1' } }
    expect(normalizePendingSync(before)).toBe(before)
  })

  it('a malformed record loses the bad entries only; nothing left reads as none', () => {
    const good = { since: 5, at: 9, title: 'Kartons' }
    expect(normalizePendingSync({ ...base, subtaskCreatesUncertain: { s1: good, s2: { since: -1, title: 'x' }, '': good, s4: { since: 1 }, s5: { ...good, extra: 1 } } }))
      .toEqual({ ...base, subtaskCreatesUncertain: { s1: good } })
    for (const broken of ['oops', 5, null, [], [good], {}, { s1: 7 }, { s1: { title: 'x' } }]) {
      const read = normalizePendingSync({ ...base, subtaskCreatesUncertain: broken })
      expect(read).toEqual(base)
      expect(read).not.toHaveProperty('subtaskCreatesUncertain')
    }
  })
})

describe('the capability decides which source has sub tasks', () => {
  it.each([['local', true], ['todoist', true], ['notion', false], ['reminders', false]] as const)('%s: %s', (source, has) => {
    expect(sourceCan(source, 'subtasks')).toBe(has)
  })
})

describe('parseSubtaskLines', () => {
  it('makes one title per line and cuts list marks and check boxes off', () => {
    expect(parseSubtaskLines('- Angebot schreiben\n* Zahlen prüfen\r\n• Folien\n1. Termin\n2) Raum\n- [ ] Offen\n- [x] Fertig\n\n   \nOhne Marke'))
      .toEqual(['Angebot schreiben', 'Zahlen prüfen', 'Folien', 'Termin', 'Raum', 'Offen', 'Fertig', 'Ohne Marke'])
  })

  it('keeps a dash or a number inside a title', () => {
    expect(parseSubtaskLines('E-Mail an 3 Kunden - heute')).toEqual(['E-Mail an 3 Kunden - heute'])
  })

  it('a text is a list only with more than one line of content', () => {
    expect(isSubtaskList('eine Zeile\n\n')).toBe(false)
    expect(isSubtaskList('eins\nzwei')).toBe(true)
  })
})

describe('subtaskProgress', () => {
  it('counts, names the first open row in list order and says when all are ticked', () => {
    expect(subtaskProgress([row('a', true), row('b'), row('c')])).toEqual({ done: 1, total: 3, next: row('b'), allDone: false })
    expect(subtaskProgress([row('a', true), row('b', true)])).toMatchObject({ done: 2, total: 2, next: null, allDone: true })
  })

  it('no rows are never "all done"', () => {
    expect(subtaskProgress(undefined)).toEqual({ done: 0, total: 0, next: null, allDone: false })
  })
})

describe('nextSubtaskWrite: the difference between what the source holds and the list', () => {
  /** Applies writes until none is left, as a push that never fails would; ids `td-<row id>` for created rows */
  const settle = (held: Subtask[], current: Subtask[]): { writes: SubtaskWrite[]; held: Subtask[]; current: Subtask[] } => {
    const writes: SubtaskWrite[] = []
    let now = current.map((entry) => ({ ...entry }))
    for (let step = 0; step < 50; step++) {
      const write = nextSubtaskWrite(held, now)
      if (!write) return { writes, held, current: now }
      writes.push(write)
      const externalId = write.kind === 'add' ? `td-${write.row.id}` : undefined
      if (write.kind === 'add') now = now.map((entry) => (entry.id === write.row.id ? { ...entry, externalId } : entry))
      held = applySubtaskWrite(held, write, externalId)
    }
    throw new Error('did not settle')
  }

  it('nothing to send when the list is what the source holds', () => {
    const rows = [row('a', false, 'td-a'), row('b', true, 'td-b')]
    expect(nextSubtaskWrite(rows, rows)).toBeNull()
    expect(nextSubtaskWrite([], [])).toBeNull()
  })

  it('a new row is created at its place, and a ticked new row is ticked by a second write', () => {
    const { writes, held } = settle([row('a', false, 'td-a')], [row('a', false, 'td-a'), row('n', true)])
    expect(writes).toEqual([
      { kind: 'add', row: row('n', true), order: 2 },
      { kind: 'done', externalId: 'td-n', done: true },
    ])
    expect(held).toEqual([row('a', false, 'td-a'), row('n', true, 'td-n')])
  })

  it('a rename, a tick and an untick of held rows', () => {
    const held = [row('a', false, 'td-a'), row('b', true, 'td-b'), row('c', false, 'td-c')]
    const current = [row('a', false, 'td-a', 'Neu'), row('b', false, 'td-b'), row('c', true, 'td-c')]
    expect(settle(held, current).writes).toEqual([
      { kind: 'title', externalId: 'td-a', title: 'Neu' },
      { kind: 'done', externalId: 'td-b', done: false },
      { kind: 'done', externalId: 'td-c', done: true },
    ])
  })

  it('removes only rows the source holds and the list lacks', () => {
    const held = [row('a', false, 'td-a'), row('b', false, 'td-b')]
    expect(settle(held, [row('b', false, 'td-b')]).writes).toEqual([{ kind: 'remove', externalId: 'td-a' }])
  })

  it('never removes a row the list has and the record lacks: it is created instead', () => {
    // The record is empty (a task made anew by a restore): the rows' old ids are stale
    const { writes } = settle([], [row('a', false, 'td-old')])
    expect(writes.map((write) => write.kind)).toEqual(['add'])
  })

  it('a new order is one order write with every id in list order', () => {
    const held = [row('a', false, 'td-a'), row('b', false, 'td-b'), row('c', false, 'td-c')]
    const current = [held[2]!, held[0]!, held[1]!]
    expect(settle(held, current).writes).toEqual([{ kind: 'order', externalIds: ['td-c', 'td-a', 'td-b'] }])
  })

  it('removes come first, then changes, then creates, the order last', () => {
    const held = [row('a', false, 'td-a'), row('b', false, 'td-b'), row('c', false, 'td-c')]
    const current = [row('n'), row('c', true, 'td-c'), row('a', false, 'td-a')]
    const result = settle(held, current)
    expect(result.writes.map((write) => write.kind)).toEqual(['remove', 'done', 'add', 'order'])
    expect(sameSubtasks(result.held, result.current)).toBe(true)
  })

  it('a row deleted while its create was on its way is held by the source and removed next', () => {
    const add: SubtaskWrite = { kind: 'add', row: row('n'), order: 1 }
    const held = applySubtaskWrite([], add, 'td-n')
    expect(nextSubtaskWrite(held, [])).toEqual({ kind: 'remove', externalId: 'td-n' })
  })
})

describe('mergeFetchedSubtasks: the list a task takes from a fetch', () => {
  it('a partial list (#952, `unlisted: \'all\'`) keeps every held row it lacks as it is', () => {
    const local = [row('a', false, 'td-a'), row('b', true, 'td-b'), row('c', false, 'td-c')]
    expect(mergeFetchedSubtasks(local, [row('td-c', true, 'td-c', 'Schritt c')], { unlisted: 'all' })).toEqual([row('a', false, 'td-a'), row('b', true, 'td-b'), row('c', true, 'td-c')])
    expect(mergeFetchedSubtasks(local, undefined, { unlisted: 'all' })).toEqual(local)
  })

  it('a list of a task the source reopened (#952, `unlisted: \'ticked\'`) keeps every held row it lacks, ticked', () => {
    const local = [row('a', false, 'td-a'), row('b', true, 'td-b'), row('c', false, 'td-c'), row('d')]
    expect(mergeFetchedSubtasks(local, [row('td-c', true, 'td-c', 'Schritt c')], { unlisted: 'ticked' }))
      .toEqual([row('a', true, 'td-a'), row('b', true, 'td-b'), row('c', true, 'td-c'), row('d')])
  })

  it('a fetched row the task holds keeps its own id and takes title and done state', () => {
    const local = [row('mine', false, 'td-1', 'Alt')]
    expect(mergeFetchedSubtasks(local, [row('td-1', true, 'td-1', 'Neu')])).toEqual([row('mine', true, 'td-1', 'Neu')])
  })

  it('a fetched row the task does not hold is new, in the source\'s order', () => {
    const local = [row('a', false, 'td-a')]
    expect(mergeFetchedSubtasks(local, [row('td-b', false, 'td-b'), row('td-a', false, 'td-a')])?.map((entry) => entry.id)).toEqual(['td-b', 'a'])
  })

  it('a ticked row the source no longer lists stays where it stood; an open one is gone', () => {
    const local = [row('a', false, 'td-a'), row('b', true, 'td-b'), row('c', false, 'td-c'), row('d', false, 'td-d')]
    const merged = mergeFetchedSubtasks(local, [row('td-a', false, 'td-a'), row('td-d', false, 'td-d')])
    expect(merged?.map((entry) => [entry.id, entry.done])).toEqual([['a', false], ['b', true], ['d', false]])
  })

  it('a row the source never held (typed here, not created yet) is never dropped by a fetch', () => {
    expect(mergeFetchedSubtasks([row('typed')], [row('td-a', false, 'td-a')])?.map((entry) => entry.id)).toEqual(['typed', 'td-a'])
  })

  it('the same list twice gives the same rows: no duplicate', () => {
    const fetched = [row('td-a', false, 'td-a'), row('td-b', true, 'td-b')]
    const once = mergeFetchedSubtasks(undefined, fetched)
    expect(mergeFetchedSubtasks(once, fetched)).toEqual(once)
    expect(mergeFetchedSubtasks(once, [...fetched, fetched[0]!])).toEqual(once)
  })

  it('nothing left reads as no sub tasks', () => {
    expect(mergeFetchedSubtasks([row('a', false, 'td-a')], undefined)).toBeUndefined()
    expect(mergeFetchedSubtasks(undefined, [])).toBeUndefined()
  })
})
