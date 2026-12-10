/**
 * @module commandPaletteFixture
 * @description The command palette fixture of the `/ui` catalog (#1164): a `CommandPalette` (the return type of
 * `useCommandPalette`) open, its groups built by the app's own `buildCommandGroups` with inert actions, provided under
 * `COMMAND_PALETTE_OVERRIDE_KEY` to the sample below it. The app's palette (its module-level open state, the focused card,
 * the shortcut) is never opened or read.
 * @responsibility
 * - Open from the start, on its own ref; `open` and `restoreFocus` do nothing
 * - The global groups as on the board (`currentPath` `/tasks`, the web rows), plus the focused card's groups when a task is
 *   given; every move is allowed (the WIP guard reads no board here); every action does nothing (the stage never lets one run either)
 * - Call inside a component setup only (a fixture runs in the sample's setup): `provide` needs one
 *
 * Dev only, like everything under `dev-tools/ui-catalog/`.
 */
import { computed, provide, ref } from 'vue'
import { buildCommandGroups, COMMAND_PALETTE_OVERRIDE_KEY, type CommandPalette, type PaletteActions } from '~/composables/useCommandPalette'
import type { Task } from '~/types/task'

const nothing = () => {}

/** Every row of the palette, inert (the web set: no desktop-only rows). */
const INERT_ACTIONS: PaletteActions = {
  addTask: nothing,
  openAll: nothing,
  openToday: nothing,
  openStatistics: nothing,
  openTrash: nothing,
  openSettings: nothing,
  openDayClose: nothing,
  sendFeedback: nothing,
  openDataTransfer: nothing,
  resetApp: nothing,
  openDetails: nothing,
  moveTo: nothing,
  setTimebox: nothing,
  setPriority: nothing,
  deleteTask: nothing,
  moveToSource: nothing,
}

export interface CommandPaletteFixture {
  t: (key: string, ...args: unknown[]) => string
  /** The card that held keyboard focus when the palette opened; none: the global groups alone. */
  task?: Task | null
}

/** Builds the fixture's `CommandPalette` (exported for its tests; samples use `provideCommandPaletteFixture`). */
export function createCommandPaletteFixture({ t, task = null }: CommandPaletteFixture): CommandPalette {
  return {
    isOpen: ref(true),
    groups: computed(() => buildCommandGroups({ t, task, canMove: () => ({ allowed: true }), currentPath: '/tasks', actions: INERT_ACTIONS })),
    hasCard: computed(() => task !== null),
    open: nothing,
    restoreFocus: nothing,
  }
}

/** Provides a palette fixture to the sample below the calling setup (a catalog fixture's body). */
export function provideCommandPaletteFixture(fixture: CommandPaletteFixture): CommandPalette {
  const palette = createCommandPaletteFixture(fixture)
  provide(COMMAND_PALETTE_OVERRIDE_KEY, palette)
  return palette
}
