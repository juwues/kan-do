/**
 * @composable useModuleStateOverride
 * @description The module-state seam of the `/ui` catalog (#1155 D2, #1162): a composable whose state lives at module
 * level (one data folder, one updater, one toaster) reads an injected override first, so a catalog sample renders the
 * real component from a fixture without touching the running app's state.
 * @responsibility
 * - Returns the value an ancestor provided under `key`, else `null`; read only inside a component setup
 *   (`getCurrentInstance()`), so a call from plain code (a store action, the updater) never injects and never warns
 * - The app never provides a key: its path is the module state alone. Only `/ui` fixtures provide one
 *   (`dev-tools/ui-catalog/`), with an object of the composable's own return type whose actions do nothing
 * @usage
 * export const THING_OVERRIDE_KEY: InjectionKey<Thing> = Symbol('thing-override')
 * export const useThing = (): Thing => useModuleStateOverride(THING_OVERRIDE_KEY) ?? moduleThing()
 * Each composable that adopts it gets a unit test: the module state without a provider, the fixture with one.
 */
import { getCurrentInstance, inject, type InjectionKey } from 'vue'

export function useModuleStateOverride<T>(key: InjectionKey<T>): T | null {
  return getCurrentInstance() ? inject(key, null) : null
}
