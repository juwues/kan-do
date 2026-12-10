/**
 * @composable useAddTarget
 * @description The source a new task is saved to (#321), shared by the add page and the "Speichern in" switch
 * in the sheet footer.
 * @responsibility
 * - `availableSources`: Local plus every connected source that can create tasks; `defaultSource` is the
 *   board's default among them (Local when the default cannot create)
 * - `targetSource`: the chosen target, reset to the default each time the add sheet opens and whenever
 *   `?mode=adhoc` toggles; never persisted
 * - `isSwitchVisible`: add route, not ad-hoc, 2+ available sources (one source: the form is as before)
 * - Singleton, module-level state like `useTaskDraft` and `useModalFooter`
 * - The `/ui` seam (#1164, `useModuleStateOverride`): inside a component setup an injected `ADD_TARGET_OVERRIDE_KEY` (a
 *   catalog fixture, built with the same `addTargetViews` from fixed sources and a choice of its own) is returned instead
 *   of the module state; the app provides none
 */
import { computed, ref, type ComputedRef, type InjectionKey, type Ref } from 'vue'
import { useRoute } from 'nuxt/app'
import { useBoardStore } from '~/store/board'
import { useIntegrationHealthStore } from '~/store/integrationHealth'
import { useTaskDraft } from '~/composables/useTaskDraft'
import { useModuleStateOverride } from '~/composables/useModuleStateOverride'
import { sourceCanCreate } from '~/lib/taskSources'
import type { SourceId } from '~/types/taskSource'

/** What `useAddTarget()` returns: the app's module state, or a `/ui` fixture's (#1164). */
export interface AddTarget {
  availableSources: ComputedRef<SourceId[]>
  defaultSource: ComputedRef<SourceId>
  targetSource: ComputedRef<SourceId>
  isSwitchVisible: ComputedRef<boolean>
  isSaving: ComputedRef<boolean>
  setTarget: (source: SourceId) => void
  resetTarget: () => void
  needsAttention: (source: SourceId) => boolean
}

/** The `/ui` seam (#1164): a catalog fixture provides an add target under this key; the app never does. */
export const ADD_TARGET_OVERRIDE_KEY: InjectionKey<AddTarget> = Symbol('add-target-override')

/** What the views are derived from: the app reads the board, the route and the draft; a fixture passes fixed values. */
export interface AddTargetInputs {
  /** Connected sources (Local is always available and not listed). */
  connected: () => readonly SourceId[]
  /** The board's default source, if any. */
  wantedDefault: () => SourceId | null | undefined
  /** The user's pick; null = the default. */
  chosen: Ref<SourceId | null>
  /** The switch's place shows (the add route, not ad-hoc). */
  onAddPlace: () => boolean
  saving: () => boolean
  needsAttention: (source: SourceId) => boolean
}

/** The add target over its inputs: one derivation for the app and the `/ui` fixtures. */
export function addTargetViews(inputs: AddTargetInputs): AddTarget {
  const availableSources = computed<SourceId[]>(() => [
    'local',
    ...inputs.connected().filter(sourceCanCreate),
  ])

  const defaultSource = computed<SourceId>(() => {
    const wanted = inputs.wantedDefault()
    return wanted && availableSources.value.includes(wanted) ? wanted : 'local'
  })

  /** The chosen target; the default until the user picks one, and again when the chosen source is gone */
  const targetSource = computed<SourceId>(() => {
    const chosen = inputs.chosen.value
    return chosen && availableSources.value.includes(chosen) ? chosen : defaultSource.value
  })

  const isSwitchVisible = computed(() => inputs.onAddPlace() && availableSources.value.length > 1)

  /** The picker stays visible but locked while the save runs */
  const isSaving = computed(() => inputs.saving())

  const setTarget = (source: SourceId) => {
    if (availableSources.value.includes(source)) inputs.chosen.value = source
  }
  const resetTarget = () => {
    inputs.chosen.value = null
  }

  return {
    availableSources,
    defaultSource,
    targetSource,
    isSwitchVisible,
    isSaving,
    setTarget,
    resetTarget,
    /** A connected source that cannot sync right now: still selectable, its tasks are saved later */
    needsAttention: inputs.needsAttention,
  }
}

const chosen = ref<SourceId | null>(null)

export function useAddTarget(): AddTarget {
  return useModuleStateOverride(ADD_TARGET_OVERRIDE_KEY) ?? moduleAddTarget()
}

function moduleAddTarget(): AddTarget {
  const boardStore = useBoardStore()
  const health = useIntegrationHealthStore()
  const route = useRoute()
  const { draftSaving } = useTaskDraft()

  return addTargetViews({
    connected: () => boardStore.connectedIntegrations,
    wantedDefault: () => boardStore.defaultSource,
    chosen,
    onAddPlace: () => route.name === 'tasks-add' && route.query.mode !== 'adhoc',
    saving: () => draftSaving.value,
    needsAttention: source => health.needsAttention(source),
  })
}
