// @vitest-environment node
/**
 * Lanes of a column (#1131): the partition, its order and labels, and that the column's items and the drag order share it.
 */
import { describe, expect, it } from 'vitest'
import { TaskStatus } from '~/types/taskStatus'
import type { Task } from '~/types/task'
import { effectiveLaneKey, laneChoices, laneIdOf, splitIntoLanes, getRenderedTaskOrder } from '~/utils/taskGrouping'
import { buildColumnItems } from '~/utils/columnItems'

const task = (id: string, extra: Partial<Task> = {}): Task =>
  ({ id, title: id, status: TaskStatus.Open, source: 'local', topic: null, activity: null, priority: 2, timeSpentSeconds: 0, timeBoxSeconds: null, ...extra }) as unknown as Task

describe('splitIntoLanes', () => {
  const tasks = [
    task('a', { topic: 'Zahlen', priority: 1 }),
    task('b', { topic: null, priority: 3 }),
    task('c', { topic: 'Angebote', priority: 4 }),
    task('d', { topic: 'Zahlen', priority: 2 }),
  ]

  it('off is one lane without a label, in the input order', () => {
    expect(splitIntoLanes(tasks, 'off')).toEqual([{ id: '', label: '', tasks }])
  })

  it('topic: by name, the lane without a topic last, cards keep their order', () => {
    const lanes = splitIntoLanes(tasks, 'topic')
    expect(lanes.map(l => [l.label, l.tasks.map(t => t.id)])).toEqual([
      ['Angebote', ['c']], ['Zahlen', ['a', 'd']], ['Ohne Thema', ['b']],
    ])
  })

  it('priority: high to low, the former 4 in High', () => {
    expect(splitIntoLanes(tasks, 'priority').map(l => [l.label, l.tasks.map(t => t.id)])).toEqual([
      ['Hoch', ['b', 'c']], ['Normal', ['d']], ['Niedrig', ['a']],
    ])
  })

  it('activity: "Ohne Aktivität" for cards without one; source: the storage location by name', () => {
    expect(splitIntoLanes([task('x', { activity: 'Schreiben' }), task('y')], 'activity').map(l => l.label)).toEqual(['Schreiben', 'Ohne Aktivität'])
    expect(splitIntoLanes([task('x', { source: 'todoist' }), task('y')], 'source').map(l => l.label)).toEqual(['Lokal', 'Todoist'])
  })

  it('Speicherort is offered only with several storage locations, else it reads as no lanes', () => {
    expect(laneChoices(false)).toEqual(['off', 'topic', 'priority', 'activity'])
    expect(laneChoices(true)).toContain('source')
    expect(effectiveLaneKey('source', false)).toBe('off')
    expect(effectiveLaneKey('topic', false)).toBe('topic')
  })

  it('laneIdOf names the lane a task lands in', () => {
    expect(laneIdOf(task('a', { topic: ' Zahlen ' }), 'topic')).toBe('topic:Zahlen')
    expect(laneIdOf(task('a', { priority: 0 }), 'priority')).toBe('priority:2')
  })
})

describe('buildColumnItems with lanes', () => {
  // Lanes by priority, stacks by topic: the topic "A" stacks in both the High and the Normal lane
  const tasks = [
    task('h1', { topic: 'A', priority: 3 }), task('n1', { topic: 'A' }), task('h2', { topic: 'A', priority: 3 }),
    task('n2', { topic: 'A' }), task('n3', { topic: null }), task('h3', { topic: 'B', priority: 3 }),
  ]
  const items = buildColumnItems({ tasks, groupKey: 'topic', expandedKeys: [], groupLabel: k => k, isMuted: () => false, laneKey: 'priority' })

  it('puts a lane label before each lane, the first flagged, stacks inside their lane', () => {
    expect(items.map(item => item.key)).toEqual([
      'lane:priority:3', 'stack:priority:3\u0000A', 'h3', 'lane:priority:2', 'n3', 'stack:priority:2\u0000A',
    ])
    expect(items.filter(item => item.kind === 'lane').map(item => item.kind === 'lane' && item.first)).toEqual([true, false])
    expect(new Set(items.map(item => item.key)).size).toBe(items.length)
  })

  it('hands sortable indices in the order the drag maps against', () => {
    const { draggableIds } = getRenderedTaskOrder(tasks, 'topic', [], undefined, 'priority')
    const sortables = items.flatMap(item =>
      item.kind === 'card' ? [[item.task.id, item.sortableIndex]] : item.kind === 'stack' ? [[item.tasks[0]!.id, item.sortableIndex]] : [])
    expect(sortables.map(([id]) => id)).toEqual(draggableIds)
    expect(sortables.map(([, index]) => index)).toEqual(draggableIds.map((_, i) => i))
  })

  it('without lanes nothing changes: no lane item', () => {
    const plain = buildColumnItems({ tasks, groupKey: null, expandedKeys: [], groupLabel: k => k, isMuted: () => false })
    expect(plain.map(item => item.key)).toEqual(tasks.map(t => t.id))
  })
})
