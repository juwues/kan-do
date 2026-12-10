/**
 * @module addTargetFixture
 * @description The add-target fixture of the `/ui` catalog (#1164): an `AddTarget` (the return type of `useAddTarget`)
 * built with the composable's own `addTargetViews` from fixed sources, provided under `ADD_TARGET_OVERRIDE_KEY` to the
 * sample below it. AddTargetSwitch renders from it, never from the board's sources, the route or the app's choice.
 * @responsibility
 * - The switch's place shows (as on `/tasks/add`), nothing saves; the choice is the fixture's own ref, so a pick (which the
 *   stage never lets run) could not reach the app's
 * - Call inside a component setup only (a fixture runs in the sample's setup): `provide` needs one
 *
 * Dev only, like everything under `dev-tools/ui-catalog/`.
 */
import { provide, ref } from 'vue'
import { ADD_TARGET_OVERRIDE_KEY, addTargetViews, type AddTarget } from '~/composables/useAddTarget'
import type { SourceId } from '~/types/taskSource'

export interface AddTargetFixture {
  connected: SourceId[]
  /** The board's default source. */
  default: SourceId
  /** Sources that cannot sync right now (the heads-up caption). */
  attention?: SourceId[]
}

/** Builds the fixture's `AddTarget` (exported for its tests; samples use `provideAddTargetFixture`). */
export function createAddTargetFixture(fixture: AddTargetFixture): AddTarget {
  return addTargetViews({
    connected: () => fixture.connected,
    wantedDefault: () => fixture.default,
    chosen: ref<SourceId | null>(null),
    onAddPlace: () => true,
    saving: () => false,
    needsAttention: source => fixture.attention?.includes(source) ?? false,
  })
}

/** Provides an add-target fixture to the sample below the calling setup (a catalog fixture's body). */
export function provideAddTargetFixture(fixture: AddTargetFixture): AddTarget {
  const target = createAddTargetFixture(fixture)
  provide(ADD_TARGET_OVERRIDE_KEY, target)
  return target
}
