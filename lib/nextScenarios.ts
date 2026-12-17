/**
 * @module nextScenarios
 * @description The scenarios of "Szenario laden" (#1036): Kan-do Next's command-palette group that puts the app into a
 * prepared state. Each scenario is a seed mode of `lib/seedScenarios.ts` with its options, so the dev seeds
 * (`?seed=<mode>`) and the test app share one fixture set. Where the group exists is `scenarioToolsEnabled`.
 * @responsibility The scenario list (order, i18n keys, seed mode and options), the gate, and the `?seed=` query of a
 * scenario for `nuxt dev` in a browser. No loading: Kan-do Next loads through `lib/kandoNext.ts`.
 */
import type { SeedMode, SeedOptions } from '~/lib/seedScenarios'

export interface NextScenario {
  /** Stable id; the i18n keys are `kandoNext.scenarios.<id>.label` / `.description` */
  id: string
  mode: SeedMode
  options?: SeedOptions
  icon: string
}

export const NEXT_SCENARIOS: readonly NextScenario[] = [
  { id: 'local', mode: 'local', icon: 'i-lucide-square-kanban' },
  { id: 'localSubtasks', mode: 'local', options: { subtasks: true }, icon: 'i-lucide-list-checks' },
  { id: 'dayClose', mode: 'dayclose', icon: 'i-lucide-sunrise' },
  { id: 'dayCloseAllDone', mode: 'dayclose', options: { allDone: true }, icon: 'i-lucide-trophy' },
  { id: 'newDay', mode: 'newday', icon: 'i-lucide-sun' },
  { id: 'newDayBack', mode: 'newday-back', icon: 'i-lucide-sun-dim' },
  { id: 'newDayNotice', mode: 'newday-notice', icon: 'i-lucide-info' },
  { id: 'demo', mode: 'demo', icon: 'i-lucide-sprout' },
  { id: 'notion', mode: 'notion', icon: 'i-kdsource-notion' },
  { id: 'notionSubItems', mode: 'notion', options: { subItems: true }, icon: 'i-lucide-network' },
  { id: 'mixed', mode: 'mixed', icon: 'i-lucide-layers' },
]

/** The scenario with `id`, or undefined. */
export const nextScenario = (id: string): NextScenario | undefined => NEXT_SCENARIOS.find(scenario => scenario.id === id)

/**
 * Where "Szenario laden" exists (D3 of #1036): the Kan-do Next build, and `nuxt dev` in a browser (the dev server's own
 * localStorage). Never `tauri dev` (the maintainer's dev data folder), the production desktop app, the E2E build or a web
 * instance. Callers pass the build literals (`__KANDO_NEXT__`, `import.meta.dev`), so every other build drops the code.
 */
export function scenarioToolsEnabled(build: { kandoNext: boolean, dev: boolean, tauri: boolean }): boolean {
  return build.kandoNext || (build.dev && !build.tauri)
}

/** The `?seed=` query of a scenario, for `nuxt dev` in a browser (`plugins/e2e-seed.client.ts` loads it). */
export function scenarioSeedQuery(scenario: NextScenario): string {
  const query = new URLSearchParams({ seed: scenario.mode })
  const options = scenario.options ?? {}
  if (options.subtasks) query.set('subtasks', '1')
  if (options.allDone) query.set('alldone', '1')
  if (options.backlog) query.set('backlog', '1')
  if (options.defaultLocal) query.set('default', 'local')
  if (options.daysAgo) query.set('daysago', String(options.daysAgo))
  if (options.noMarker) query.set('nomarker', '1')
  if (options.subItems) query.set('subitems', '1')
  return query.toString()
}
