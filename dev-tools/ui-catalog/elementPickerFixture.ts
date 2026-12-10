/**
 * @module elementPickerFixture
 * @description The element picker fixture of the `/ui` catalog (#1165): an `ElementPicker` (the return type of
 * `useElementPicker`) that is active over a fixed candidate, provided under `ELEMENT_PICKER_OVERRIDE_KEY` to the sample below
 * it. `ElementPickerBar` renders its hint bar and outline from it; the app's picker adds no listener to the page, swallows no
 * click and picks nothing.
 * @responsibility
 * - Active from the start; `start` resolves with no pick and `cancel` does nothing (the stage holds the button's click anyway)
 * - The candidate is a detached element carrying the component marker (`data-component`) with a bounding box the sample
 *   gives it, in the sample frame's own coordinates (the bar's outline is `position: fixed`, which a stage resolves against
 *   itself, not against the window); no candidate: the hint bar alone, before the pointer has found anything
 * - Call inside a component setup only (a fixture runs in the sample's setup): `provide` needs one
 *
 * Dev only, like everything under `dev-tools/ui-catalog/`.
 */
import { computed, provide, readonly, shallowRef } from 'vue'
import { ELEMENT_PICKER_OVERRIDE_KEY, type ElementPicker } from '~/composables/useElementPicker'
import { COMPONENT_ATTR, elementLabel } from '~/lib/feedback/describeElement'

export interface CandidateBox {
  top: number
  left: number
  width: number
  height: number
}

/** A detached stand-in for the element under the pointer: named like a component, boxed by `boxOf` on every read (the bar polls it each frame). */
export function createFixtureCandidate(component: string, boxOf: () => CandidateBox | null): Element {
  const element = document.createElement('div')
  element.setAttribute(COMPONENT_ATTR, component)
  element.getBoundingClientRect = () => {
    const box = boxOf() ?? { top: 0, left: 0, width: 0, height: 0 }
    return DOMRect.fromRect({ x: box.left, y: box.top, width: box.width, height: box.height })
  }
  return element
}

/** Builds the fixture's `ElementPicker` (exported for its tests; samples use `provideElementPickerFixture`). */
export function createElementPickerFixture(candidate: Element | null): ElementPicker {
  return {
    active: readonly(shallowRef(true)),
    candidate: computed(() => candidate),
    label: computed(() => (candidate ? elementLabel(candidate) : '')),
    start: async () => null,
    cancel: () => {},
  }
}

/** Provides a picker fixture to the sample below the calling setup. */
export function provideElementPickerFixture(candidate: Element | null): ElementPicker {
  const picker = createElementPickerFixture(candidate)
  provide(ELEMENT_PICKER_OVERRIDE_KEY, picker)
  return picker
}
