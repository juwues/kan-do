/**
 * #1267: the reduced card menu a touch tap opens on the phone. One move per other column in board order, the planning
 * command on Offen and Wartet cards, then "Details öffnen", then Delete; each item runs the same code path as the full menu.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { ref } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import type { Task } from '~/types/task'
import { TaskStatus } from '~/types/taskStatus'
import { setTestLocale } from '../helpers/i18n'

const navigateTo = vi.hoisted(() => vi.fn())
vi.mock('nuxt/app', () => ({ navigateTo }))
const moveOrSwapToStatus = vi.fn(async () => true)
const canMoveOrSwapToStatus = vi.fn((_id: string, _status: TaskStatus) => ({ allowed: true }) as { allowed: boolean, reason?: string })
vi.mock('~/composables/useTaskOperations', () => ({
  useTaskOperations: () => ({ moveOrSwapToStatus, canMoveOrSwapToStatus }),
}))
const deleteTaskWithUndo = vi.hoisted(() => vi.fn())
vi.mock('~/composables/useTaskDeletion', () => ({ useTaskDeletion: () => ({ deleteTaskWithUndo }) }))
vi.mock('~/composables/useTaskMove', () => ({ useTaskMove: () => ({ moveTaskToSource: vi.fn() }) }))
const planForToday = vi.hoisted(() => vi.fn(async (_id: string) => true))
const notToday = vi.hoisted(() => vi.fn(async (_id: string) => true))
vi.mock('~/composables/usePlanMoves', () => ({ usePlanMoves: () => ({ planForToday, notToday }) }))

/* eslint-disable import/first -- order-sensitive: mocks must be registered before the SUT is imported */
import { useTaskContextMenu } from '~/composables/useTaskContextMenu'
import { useTasksStore } from '~/store/tasks'
/* eslint-enable import/first */

type Item = { label?: string, disabled?: boolean, color?: string, children?: Item[], onSelect?: () => void }

const makeTask = (extra: Partial<Task> = {}): Task => ({
  id: 'a', source: 'local', externalId: null, title: 'Write report', status: TaskStatus.Open, activity: null, topic: null, topicColorCode: null,
  priority: 2, notes: null, timeBoxSeconds: null, timeSpentSeconds: 0, timerId: null, ...extra,
})

const groupsOf = (task: Task): Item[][] => {
  useTasksStore().setTasks([task])
  return useTaskContextMenu(ref(task)).reducedMenuItems.value as Item[][]
}
const labelsOf = (task: Task) => groupsOf(task).map(group => group.map(i => i.label))

describe('useTaskContextMenu: the reduced tap menu (#1267)', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
    for (const fn of [moveOrSwapToStatus, planForToday, notToday, navigateTo, deleteTaskWithUndo]) fn.mockClear()
    canMoveOrSwapToStatus.mockReset().mockReturnValue({ allowed: true })
    setTestLocale('de')
  })

  it('an Offen card: the other three columns, Nicht für heute planen | Details öffnen | Löschen', () => {
    expect(labelsOf(makeTask())).toEqual([
      ['Verschieben in „Jetzt“', 'Verschieben in „Wartet“', 'Verschieben in „Erledigt“', 'Nicht für heute planen'],
      ['Details öffnen'],
      ['Löschen'],
    ])
  })

  it('a Jetzt card has no planning command', () => {
    expect(labelsOf(makeTask({ status: TaskStatus.Progress }))[0])
      .toEqual(['Verschieben in „Offen“', 'Verschieben in „Wartet“', 'Verschieben in „Erledigt“'])
  })

  it('a Wartet card off today offers Für heute einplanen, which plans it', () => {
    const groups = groupsOf(makeTask({ status: TaskStatus.Waiting, notPlanned: true }))
    expect(groups[0]!.map(i => i.label))
      .toEqual(['Verschieben in „Offen“', 'Verschieben in „Jetzt“', 'Verschieben in „Erledigt“', 'Für heute einplanen'])
    groups[0]![3]!.onSelect!()
    expect(planForToday).toHaveBeenCalledWith('a')
  })

  it('an Erledigt card: Offen, Jetzt, Wartet, no planning command', () => {
    expect(labelsOf(makeTask({ status: TaskStatus.Done }))[0])
      .toEqual(['Verschieben in „Offen“', 'Verschieben in „Jetzt“', 'Verschieben in „Wartet“'])
  })

  it('Nicht für heute planen on a planned card runs the planning move', () => {
    groupsOf(makeTask())[0]!.find(i => i.label === 'Nicht für heute planen')!.onSelect!()
    expect(notToday).toHaveBeenCalledWith('a')
  })

  it('a move runs the swap-aware move of every other surface', () => {
    groupsOf(makeTask())[0]![0]!.onSelect!()
    expect(moveOrSwapToStatus).toHaveBeenCalledWith('a', TaskStatus.Progress)
  })

  it('a refused Jetzt stays in the list, disabled, with the reason', () => {
    canMoveOrSwapToStatus.mockImplementation((_id, status) => status === TaskStatus.Progress ? { allowed: false, reason: 'progressFull' } : { allowed: true })
    const jetzt = groupsOf(makeTask())[0]![0]!
    expect(jetzt.label).toBe('Verschieben in „Jetzt“ (max. erreicht)')
    expect(jetzt.disabled).toBe(true)
  })

  it('a full Jetzt the card can swap into is a plain, enabled move', () => {
    const jetzt = groupsOf(makeTask({ status: TaskStatus.Waiting }))[0]![1]!
    expect(jetzt).toMatchObject({ label: 'Verschieben in „Jetzt“', disabled: false })
    expect(canMoveOrSwapToStatus).toHaveBeenCalledWith('a', TaskStatus.Progress)
  })

  it('Details öffnen opens the sheet; Löschen deletes with undo and is the error colour', () => {
    const groups = groupsOf(makeTask())
    groups[1]![0]!.onSelect!()
    expect(navigateTo).toHaveBeenCalledWith('/tasks/a')
    expect(groups[2]![0]!.color).toBe('error')
    groups[2]![0]!.onSelect!()
    expect(deleteTaskWithUndo).toHaveBeenCalledWith('a', undefined)
  })

  it('a source that cannot delete has no delete group', () => {
    expect(labelsOf(makeTask({ source: 'reminders' }))).toHaveLength(2)
  })
})
