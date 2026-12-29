import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, matchesGlob as pathMatchesGlob } from 'node:path'
import { describe, expect, it } from 'vitest'
import GateProgressReporter from '../../scripts/e2e-gate-reporter.mjs'
import {
  bodySpecNames, changedTextStrings, isStyleOnlyVue, listSpecs, localeStrings, parseProgress, parsePr, readE2eSources, resumeArgs, selectE2e, settleLoad, specsImportingHelpers,
  specsMentioning, testIdStrings, docBlockChanged, vueChangeKind, vueStyleJudge,
} from '../../scripts/e2e-gate.mjs'
import {
  awaitQuietLoad, dirtyOutside, e2eArgs, e2eRefusal, findFreePort, loadRefusal, parseSummary, satisfyingStamps, stampKey, stampPath, workerArgs,
} from '../../scripts/release/e2e.mjs'

// The pre-merge gate (#355): pure tier selection, stamp keys, the run arguments and a guard that keeps the
// checked-in rules in step with the tree.

const root = resolve(__dirname, '../..')
// `path.matchesGlob` compiles the glob on every call; the guards below try every map glob on every tracked file, which took
// 21 s of a 30 s budget under machine load (#928). A file can only match a glob that starts with the glob's literal prefix
// (the text before its first special character), so that cheap check runs first; the result is matchesGlob's own.
const literalPrefix = new Map<string, string>()
const matchesGlob = (file: string, glob: string) => {
  let prefix = literalPrefix.get(glob)
  if (prefix === undefined) literalPrefix.set(glob, prefix = glob.slice(0, glob.search(/[*?[{(!+@\\]|$/)))
  return file.startsWith(prefix) && pathMatchesGlob(file, glob)
}

interface Config { smoke: string[], inert?: { area: string, paths: string[] }, docBlock?: { specs: string[] }, design?: { paths: string[], specs: string[] }, visual?: { paths: string[], specs: string[] }, map: { area?: string, paths: string[], specs: string[], risk?: boolean, style?: boolean }[] }
const config = JSON.parse(readFileSync(resolve(root, '.claude/hooks/e2e-gate.json'), 'utf8')) as Config
const existingSpecs = listSpecs(root)
/** One file per glob of the former `full` list (#446): none of them selects the whole suite any more. */
const FORMER_FULL_FILES = [
  'store/tasks.ts', 'composables/useTaskSync.ts', 'composables/useBoardDndKit.ts', 'composables/useColumnSortable.ts', 'composables/useStackExpansion.ts',
  'components/board/SortableTaskWrapper.vue', 'components/board/ColumnDropZone.vue', 'components/task/TaskStack.vue', 'integrations/NotionIntegration.ts',
  'server/api/notion/tasks.get.ts', 'lib/dataStorage.ts', 'lib/taskSources.ts', 'lib/taskDates.ts', 'lib/secrets.ts', 'utils/dataFile/exportImport.ts',
  'src-tauri/src/data_file.rs', 'tests/e2e/snapshots/visual-regression.spec.ts/board.png', 'tests/e2e/helpers/seed.ts', 'tests/e2e/playwright.config.ts',
  'tests/e2e/global-setup.ts', 'app.config.ts', 'assets/css/board.css', 'nuxt.config.ts', 'package.json', 'package-lock.json',
  'plugins/00.data-storage.client.ts', 'plugins/pinia.ts', 'plugins/e2e-seed.client.ts', 'plugins/secrets.client.ts', 'types/dataFile.ts', 'types/store/x.ts',
  'types/task.ts', 'types/taskSource.ts', 'types/taskPosition.ts', 'types/state.ts', 'types/pendingTimeUpdate.ts', 'utils/mapHelpers.ts', 'lib/dataBackendTauri.ts',
  'lib/dataStatus.ts', 'lib/secretsBootstrap.ts', 'lib/integrationHealth.ts',
]

/** The specs that assert a button's height or size (#456, `rg` audit of tests/e2e): a change to the button theme in app.config.ts must select all of them. */
const BUTTON_HEIGHT_SPECS = ['source-connections', 'day-close', 'ui-catalog', 'add-task-slot', 'add-task-visible', 'sources-settings', 'archive-feature', 'new-day-recap', 'app-nav']

const e2eSources = readE2eSources(root)
/** The screenshot spec a style change on a UI path, or a changed baseline, adds (`visual` in e2e-gate.json, #684). */
const VISUAL = config.visual!.specs
/** The rendered design scan a file adds (`design` in e2e-gate.json). */
const designFor = (file: string) => (config.design?.paths ?? []).some(glob => matchesGlob(file, glob)) ? config.design!.specs : []

const select = (input: { files?: string[] | null, filesComplete?: boolean, body?: string, env?: Record<string, string>, styleOnlyVue?: string[] }) =>
  selectE2e({
    files: input.files === undefined ? ['components/settings/DataBackupList.vue'] : input.files,
    filesComplete: input.filesComplete,
    body: input.body,
    env: input.env,
    config,
    existingSpecs,
    isStyleOnlyVueFile: file => ({ styleOnly: (input.styleOnlyVue ?? []).includes(file), failed: false }),
    specsImportingHelper: helpers => specsImportingHelpers(helpers, e2eSources),
  })

describe('selectE2e', () => {
  it('skips a PR whose files are all docs-only', () => {
    const result = select({ files: ['docs/release.md', 'README.md', '.claude/hooks/verify.sh'] })
    expect(result).toMatchObject({ tier: 'skip', specs: [] })
  })

  it('does not skip a docs-only list when it is empty or unresolved', () => {
    expect(select({ files: [] }).tier).toBe('full')
    expect(select({ files: null })).toMatchObject({ tier: 'full', reason: 'file list unresolved' })
  })

  it('runs the full suite for E2E_GATE=full in the environment', () => {
    const result = select({ files: ['utils/middleEllipsis.ts'], env: { E2E_GATE: 'full' } })
    expect(result).toMatchObject({ tier: 'full', reason: 'E2E_GATE=full', key: 'full' })
    expect(result.specs).toEqual(existingSpecs)
  })

  it('has no automatic full tier: no label and no glob selects the whole suite (#446)', () => {
    expect(config).not.toHaveProperty('full')
    // the former full globs, and a label that no longer exists, all stay targeted
    for (const file of FORMER_FULL_FILES) expect(select({ files: [file, 'tests/store/tasks.test.ts'] }).tier, file).toBe('targeted')
    expect(select({ files: ['store/tasks.ts'], body: 'label e2e-full' }).tier).toBe('targeted')
  })

  it('treats a full page of files from gh as a possibly truncated list', () => {
    const files = Array.from({ length: 100 }, (_, i) => `components/ui/File${i}.vue`)
    expect(select({ files }).tier).toBe('full')
  })

  it('trusts a complete file list of any length (paginated REST in the hook, git diff in CI)', () => {
    const files = Array.from({ length: 250 }, (_, i) => `tests/store/file${i}.test.ts`)
    expect(select({ files: [...files, 'components/Board.vue'], filesComplete: true }).tier).toBe('targeted')
    expect(select({ files, filesComplete: true }).tier).toBe('skip')
  })

  // One file per former full glob and the specs (beyond smoke) its area must run.
  it.each([
    ['store/tasks.ts', ['drag-sync', 'pending-sync', 'done-drop', 'carry-over', 'trash']],
    ['store/topicStyles.ts', ['topic-management']],
    ['composables/useTaskSync.ts', ['drag-sync', 'pending-sync', 'task-move-source']],
    ['composables/useBoardDndKit.ts', ['done-drop', 'stack-dnd', 'jetzt-drag-back', 'grouped-dnd', 'mobile-swipe']],
    ['composables/useColumnSortable.ts', ['sorting', 'dnd-open-column-gap']],
    ['composables/useStackExpansion.ts', ['stack-motion', 'stack-sole-drag']],
    ['components/board/SortableTaskWrapper.vue', ['stack-dnd', 'visual-regression']],
    ['components/board/ColumnDropZone.vue', ['done-drop', 'visual-regression']],
    ['components/task/TaskStack.vue', ['stack-a11y', 'stack-pill-title', 'visual-regression']],
    ['integrations/NotionIntegration.ts', ['notion-pagination', 'notion-native-status', 'pending-sync']],
    ['server/api/notion/tasks.get.ts', ['notion-pagination', 'source-connections']],
    ['lib/dataStorage.ts', ['data-settings', 'web-data-transfer']],
    ['lib/taskSources.ts', ['mixed-board', 'task-move-source']],
    ['lib/taskDates.ts', ['carry-over', 'new-day-recap']],
    ['lib/secrets.ts', ['github-settings', 'feedback']],
    ['utils/dataFile/exportImport.ts', ['data-settings', 'web-data-transfer']],
    ['plugins/pinia.ts', ['data-settings', 'web-data-transfer']],
    ['plugins/e2e-seed.client.ts', ['mixed-board', 'new-day-recap', 'sorting']],
    ['types/dataFile.ts', ['data-settings', 'web-data-transfer']],
    ['types/task.ts', ['drag-sync', 'done-drop']],
    ['src-tauri/src/data_file.rs', ['data-settings', 'desktop-pages-shots']],
    ['assets/css/board.css', ['visual-regression', 'a11y']],
    // timers, recap, trash, topics, timebox, focus overlay, delete/undo, settings pages (review of #447, M1 and M2)
    ['lib/taskTimers.ts', ['timer-lifecycle', 'focus-overlay']],
    ['composables/useTaskTimerDriver.ts', ['timer-lifecycle', 'focus-overlay']],
    // app.vue is part of the app shell rule, deliberately broad: see 'app shell and archive mappings (#493)'
    ['composables/useFocusOverlay.ts', ['focus-overlay', 'jetzt-current-card']],
    ['components/recap/NewDayRecap.vue', ['new-day-recap', 'day-close']],
    ['composables/useNewDayRecap.ts', ['new-day-recap', 'archive-feature']],
    ['components/trash/TrashEntryRow.vue', ['trash', 'stack-delete-gap']],
    ['lib/trash.ts', ['trash']],
    ['pages/trash.vue', ['trash']],
    ['composables/useDeleteHold.ts', ['stack-delete-gap', 'completion-undo']],
    ['composables/useUndoWindow.ts', ['trash', 'completion-undo']],
    ['components/topic/TopicEditor.vue', ['topic-management']],
    ['lib/topicStyles.ts', ['topic-management']],
    ['pages/settings/topics.vue', ['topic-management']],
    ['lib/timeboxChipMemory.ts', ['timebox-nudge', 'timebox-progress-chip', 'timebox-presets']],
    ['composables/useTimeboxSuggestion.ts', ['timebox-nudge', 'timebox-progress-chip', 'timebox-presets']],
    ['types/timeboxSuggestion.ts', ['timebox-nudge', 'timebox-progress-chip']],
    ['pages/settings/sources.vue', ['sources-settings', 'source-connections']],
    ['components/settings/SourceRow.vue', ['sources-settings']],
    ['pages/settings/updates.vue', ['updates', 'whats-new']],
    ['components/settings/GithubTokenRow.vue', ['github-settings']],
    ['types/notion.ts', ['notion-pagination', 'notion-setup-stepper']],
    ['types/todoistTask.ts', ['mixed-board-features', 'sources-settings']],
  ])('maps the former risk-area file %s to its related specs, not the whole suite', (file, expected) => {
    const result = select({ files: [file, 'tests/store/tasks.test.ts'] }) // a unit test keeps a css or snapshot file out of the style tier
    expect(result.tier).toBe('targeted')
    expect(result.unmapped).toEqual([])
    expect(result.specs).toEqual(expect.arrayContaining([...config.smoke, ...expected]))
    expect(result.specs.length).toBeLessThan(existingSpecs.length / 2)
  })

  it.each([
    'package.json', 'package-lock.json', 'nuxt.config.ts',
  ])('runs smoke + visual-regression + the server error page spec when the dependency or build config %s changes (#541)', (file) => {
    const result = select({ files: [file] })
    expect(result).toMatchObject({ tier: 'targeted', unmapped: [] })
    expect(result.specs).toEqual([...new Set([...config.smoke, ...designFor(file), 'visual-regression', 'server-error-page', 'overlay-scrim'])].sort())
  })

  // #541: the spec proves server/error-handler.ts still wraps Nuxt's handler (nuxt.config.ts wires it, a Nuxt/Nitro bump can break it)
  it('runs the server error page spec when the error handler changes, next to the source specs of server/** (#541)', () => {
    const result = select({ files: ['server/error-handler.ts'] })
    expect(result).toMatchObject({ tier: 'targeted', unmapped: [] })
    expect(result.specs).toEqual(expect.arrayContaining([...config.smoke, 'server-error-page', 'notion-stub-sync']))
  })

  // #456: app.config.ts is also the button theme (#424): visual-regression plus the specs that assert a button's height
  it('runs visual-regression and the button-height specs when app.config.ts changes', () => {
    const result = select({ files: ['app.config.ts'] })
    expect(result).toMatchObject({ tier: 'targeted', unmapped: [] })
    expect(result.specs).toEqual(expect.arrayContaining([...config.smoke, ...designFor('app.config.ts'), 'visual-regression', ...BUTTON_HEIGHT_SPECS]))
  })

  it('runs smoke + a documented set when playwright.config.ts or global-setup.ts changes', () => {
    for (const file of ['tests/e2e/playwright.config.ts', 'tests/e2e/global-setup.ts']) {
      const result = select({ files: [file] })
      expect(result.tier).toBe('targeted')
      expect(result.unmapped).toEqual([])
      expect(result.specs).toEqual([...new Set([...config.smoke, 'visual-regression', 'i18n', 'notion-pagination', 'board-wide-layout'])].sort())
    }
  })

  describe('helper changes run the specs that import the helper (#446)', () => {
    it('adds the importers of a changed helper to smoke, derived from the imports', () => {
      const result = select({ files: ['tests/e2e/helpers/notionWizard.ts'] })
      expect(result.tier).toBe('targeted')
      expect(result.unmapped).toEqual([])
      expect(result.specs).toEqual([...new Set([...config.smoke, 'sources-settings', 'welcome-setup', 'motion-guard'])].sort())
    })

    it('follows imports between helpers: a constants.ts change reaches the importers of seed.ts and dnd.ts', () => {
      const result = select({ files: ['tests/e2e/helpers/constants.ts'] })
      expect(result.specs).toEqual(expect.arrayContaining(['notion-pagination', 'stack-mobile', 'timebox-nudge', 'done-drop', 'a11y', 'visual-regression']))
    })

    it('reads the specs of every helper from the tree, none is left out', () => {
      const helpers = Object.keys(e2eSources).filter(path => path.startsWith('tests/e2e/helpers/'))
      expect(helpers.length).toBeGreaterThan(0)
      for (const helper of helpers) expect(select({ files: [helper] }).unmapped, helper).toEqual([])
    })

    it('resolves relative imports of a synthetic tree, with and without extension, and ignores unrelated specs', () => {
      const sources = {
        'tests/e2e/helpers/a.ts': 'export const a = 1',
        'tests/e2e/helpers/b.ts': "import { a } from './a'\nexport const b = a",
        'tests/e2e/x.spec.ts': "import { b } from './helpers/b'",
        'tests/e2e/y.spec.ts': "import { a } from './helpers/a.ts'",
        'tests/e2e/z.spec.ts': "import { c } from './helpers/c'",
      }
      expect(specsImportingHelpers(['tests/e2e/helpers/a.ts'], sources)).toEqual(['x', 'y'])
      expect(specsImportingHelpers(['tests/e2e/helpers/b.ts'], sources)).toEqual(['x'])
      expect(specsImportingHelpers([], sources)).toEqual([])
    })
  })

  describe('tests/ files and the gate\'s own files (review of #447, L3 to L5)', () => {
    it('reports a changed helper that no spec imports as unmapped, and runs smoke only for it', () => {
      const lonely = { 'tests/e2e/helpers/lonely.ts': 'export const a = 1', 'tests/e2e/x.spec.ts': 'test("x")' }
      const result = selectE2e({
        files: ['tests/e2e/helpers/lonely.ts'], config, existingSpecs, specsImportingHelper: helpers => specsImportingHelpers(helpers, lonely),
      })
      expect(result).toMatchObject({ tier: 'targeted', unmapped: ['tests/e2e/helpers/lonely.ts'] })
      expect(result.specs).toEqual([...config.smoke].sort())
    })

    it('finds the importers of a helper in a subdirectory, and reads such helpers from the tree', () => {
      const sources = {
        'tests/e2e/helpers/sub/deep.ts': 'export const d = 1',
        'tests/e2e/helpers/top.ts': "import { d } from './sub/deep'\nexport const t = d",
        'tests/e2e/x.spec.ts': "import { t } from './helpers/top'",
        'tests/e2e/y.spec.ts': "import { d } from './helpers/sub/deep.ts'",
      }
      expect(specsImportingHelpers(['tests/e2e/helpers/sub/deep.ts'], sources)).toEqual(['x', 'y'])
      const dir = mkdtempSync(join(tmpdir(), 'kando-gate-src-'))
      mkdirSync(join(dir, 'tests/e2e/helpers/sub'), { recursive: true })
      writeFileSync(join(dir, 'tests/e2e/helpers/sub/deep.ts'), 'export const d = 1')
      writeFileSync(join(dir, 'tests/e2e/helpers/top.ts'), 'export const t = 1')
      writeFileSync(join(dir, 'tests/e2e/x.spec.ts'), '')
      expect(Object.keys(readE2eSources(dir)).sort()).toEqual(['tests/e2e/helpers/sub/deep.ts', 'tests/e2e/helpers/top.ts', 'tests/e2e/x.spec.ts'])
      rmSync(join(dir, 'tests/e2e/helpers'), { recursive: true })
      expect(Object.keys(readE2eSources(dir))).toEqual(['tests/e2e/x.spec.ts']) // a missing helpers directory never throws
      rmSync(dir, { recursive: true, force: true })
    })

    it('maps the Notion stub fixtures to the specs that read them', () => {
      const result = select({ files: ['tests/fixtures/notion/tasks.json'] })
      expect(result.unmapped).toEqual([])
      expect(result.specs).toEqual(expect.arrayContaining([...config.smoke, 'notion-native-status', 'carry-over', 'drag-sync']))
    })

    it('exempts only unit-test files, their helpers and unit fixtures from unmapped', () => {
      expect(select({ files: ['tests/store/tasks.test.ts', 'tests/components/task/TaskCard.open.spec.ts', 'tests/helpers/i18n.ts', 'tests/setup/i18n.ts', 'tests/fixtures/todoist/x.json'] }).unmapped).toEqual([])
      expect(select({ files: ['tests/e2e/notes.json', 'tests/fixtures/notion/new-file.json'] }).unmapped).toEqual(['tests/e2e/notes.json'])
    })

    it.each([
      '.claude/hooks/e2e-gate.json', '.claude/hooks/e2e-before-merge.sh', '.claude/hooks/e2e-merge-parse.pl', 'scripts/e2e-gate.mjs', 'scripts/e2e-coverage.mjs',
    ])('does not treat the gate file %s as docs-only: smoke plus its own spot-check set', (file) => {
      const result = select({ files: [file, 'docs/a.md'] })
      expect(result).toMatchObject({ tier: 'targeted', unmapped: [] })
      expect(result.specs).toEqual(expect.arrayContaining([...config.smoke, 'drag-sync', 'data-settings', 'timer-lifecycle']))
      expect(result.specs.length).toBeLessThan(existingSpecs.length / 2)
      expect(select({ files: [file] }).tier).toBe('targeted')
    })

    it.each(['docs/copy/terms.json', 'docs/copy/terms.lock.json'])('does not treat the term registry %s as docs-only and runs the copy-editor spec (#486)', (file) => {
      const result = select({ files: [file] })
      expect(result.tier).toBe('targeted')
      expect(result.specs).toEqual(expect.arrayContaining([...config.smoke, 'copy-editor']))
      expect(select({ files: ['docs/copy/voice.md'] }).tier).toBe('skip')
    })

    it('treats the Impeccable design sidecar as docs, next to DESIGN.md (#494)', () => {
      expect(select({ files: ['DESIGN.md', '.impeccable/design.json'] })).toMatchObject({ tier: 'skip', reason: 'docs-only' })
      expect(select({ files: ['.impeccable/design.json'] }).unmapped ?? []).toEqual([])
    })

    it('does not skip the sidecar together with code, nor other .impeccable files (#494)', () => {
      expect(select({ files: ['.impeccable/design.json', 'lib/icons.ts'] }).tier).not.toBe('skip')
      expect(select({ files: ['.impeccable/config.json'] }).tier).not.toBe('skip')
    })

    it('skips a diff of only docs and unit-test files, not one with an E2E input (#902)', () => {
      expect(select({ files: ['.claude/rules/task-sources.md', 'tests/config/x.test.ts'] })).toMatchObject({ tier: 'skip', reason: 'docs-only', specs: [] })
      expect(select({ files: ['tests/stores/a.test.ts', 'tests/helpers/b.ts'] }).tier).toBe('skip')
      expect(select({ files: ['docs/a.md', 'tests/e2e/helpers/seed.ts'] }).tier).not.toBe('skip')
      expect(select({ files: ['docs/a.md', 'tests/fixtures/notion/new-file.json'] }).tier).not.toBe('skip')
      expect(select({ files: ['docs/a.md', 'tests/config/x.test.ts', 'tests/e2e/smoke.spec.ts'] }).tier).not.toBe('skip')
    })

    it('does not skip a unit-test file together with the gate files or code (#902)', () => {
      expect(select({ files: ['tests/config/x.test.ts', 'scripts/e2e-gate.mjs'] }).tier).toBe('targeted')
      expect(select({ files: ['tests/config/x.test.ts', 'utils/middleEllipsis.ts'] }).tier).not.toBe('skip')
      expect(select({ files: ['tests/config/x.test.ts'], env: { E2E_GATE: 'full' } }).tier).toBe('full')
    })

    it('skips a PR that only touches the AI eval bench (#1113)', () => {
      expect(select({ files: ['ai/src/evals.py', 'ai/datasets/cases.json', 'ai/pyproject.toml', 'ai/uv.lock', 'ai/langfuse/up.sh'] })).toMatchObject({ tier: 'skip', reason: 'docs-only', specs: [], unmapped: [] })
      expect(select({ files: ['ai/results/subtask-split.summary.json', 'docs/ai/README.md', 'tests/config/x.test.ts'] }).tier).toBe('skip')
    })

    it('does not skip the prompt the app build compiles, alone or with bench files (#1113)', () => {
      expect(select({ files: ['ai/prompts/subtask-split.json'] }).tier).not.toBe('skip')
      expect(select({ files: ['ai/prompts/subtask-split.json', 'ai/src/evals.py'] }).tier).not.toBe('skip')
      expect(select({ files: ['ai/src/evals.py'], env: { E2E_GATE: 'full' } }).tier).toBe('full')
    })

    it('does not list bench files as unmapped next to app code (#1113)', () => {
      const result = select({ files: ['ai/src/evals.py', 'utils/middleEllipsis.ts'] })
      expect(result.tier).toBe('targeted')
      expect(result.unmapped).not.toContain('ai/src/evals.py')
    })

    it('keeps the rest of .claude/ docs-only', () => {
      expect(select({ files: ['.claude/hooks/verify.sh', '.claude/rules/e2e.md', '.claude/issue-workflow.md'] }).tier).toBe('skip')
    })
  })

  describe('style tier (#375)', () => {
    it('runs only the design scan when every file is a stylesheet, a snapshot or docs, even in a risk area', () => {
      const result = select({ files: ['assets/css/dnd.css', 'components/task/TaskStack.css', 'tests/e2e/snapshots/visual-regression.spec.ts/board.png', 'docs/design/backlog.md'] })
      expect(result).toMatchObject({ tier: 'targeted', reason: 'style-only + design scan + visual baselines + baseline specs', specs: [...config.design!.specs, ...VISUAL].toSorted() })
    })

    it('runs the design scan and the screenshots for a .vue file whose changed lines all lie in <style>, even in a risk area', () => {
      const result = select({ files: ['components/board/ColumnDropZone.vue', 'docs/a.md'], styleOnlyVue: ['components/board/ColumnDropZone.vue'] })
      expect(result).toMatchObject({ tier: 'targeted', specs: [...config.design!.specs, ...VISUAL].toSorted() })
    })

    it('runs the screenshots for a PR that only re-records baselines (#684: PR 683 ran no E2E), and the owning spec of any other baseline', () => {
      expect(select({ files: ['tests/e2e/snapshots/visual-regression.spec.ts/board.png', 'docs/design/backlog.md'] })).toMatchObject({ tier: 'targeted', specs: VISUAL })
      expect(select({ files: ['tests/e2e/snapshots/state-structure.spec.ts/x.aria.yml'] })).toMatchObject({ tier: 'targeted', specs: ['state-structure'] })
      expect(select({ files: ['tests/e2e/snapshots/ui-catalog/Board.json'] })).toMatchObject({ tier: 'style', specs: [] }) // a folder that names no spec
      expect(select({ files: ['tests/e2e/snapshots/gone.spec.ts/x.png'] })).toMatchObject({ tier: 'style', specs: [] }) // a spec that no longer exists is never run
    })

    it('selects the owning spec of a baseline that comes with code, in every tier', () => {
      expect(select({ files: ['store/tasks.ts', 'tests/e2e/snapshots/state-structure.spec.ts/x.aria.yml'] }).specs).toContain('state-structure')
    })

    it('keeps tier style for a stylesheet outside the UI paths', () => {
      expect(select({ files: ['scripts/report.css', 'docs/a.md'] })).toMatchObject({ tier: 'style', specs: [] })
    })

    it('adds the specs of the E2E-specs line to the style tier and reports an unknown name (#684)', () => {
      const result = select({ files: ['tests/e2e/snapshots/ui-catalog/Board.json'], body: 'E2E-specs: a11y no-such-spec' })
      expect(result).toMatchObject({ tier: 'targeted', specs: ['a11y'], unknown: ['no-such-spec'], reason: 'style-only + E2E-specs line' })
      expect(select({ files: ['tests/e2e/snapshots/ui-catalog/Board.json'], body: 'E2E-specs: none, the baselines are checked by hand' })).toMatchObject({ tier: 'style', specs: [] })
      expect(select({ files: ['tests/e2e/snapshots/ui-catalog/Board.json'], body: 'E2E-specs: nope' })).toMatchObject({ tier: 'style', specs: [], unknown: ['nope'] })
    })

    it('keeps a .vue file with a <template> or <script> change in its tier', () => {
      expect(select({ files: ['components/task/TaskStack.vue', 'assets/css/dnd.css'] })).toMatchObject({ tier: 'targeted', reason: 'smoke + mapped + touched specs' })
      expect(select({ files: ['components/settings/DataBackupList.vue', 'components/ui/tokens.css'] }).tier).toBe('targeted')
    })

    it('does not run the style tier when a store file comes with the css', () => {
      expect(select({ files: ['assets/css/dnd.css', 'store/tasks.ts'] }).tier).toBe('targeted')
      expect(select({ files: ['components/ui/tokens.css', 'utils/middleEllipsis.ts'] }).tier).toBe('targeted')
    })

    it('runs the touched specs and the named ones when the PR also changes tests/e2e specs, not the smoke set', () => {
      const result = select({ files: ['assets/css/dnd.css', 'tests/e2e/a11y.spec.ts', 'tests/e2e/gone-spec.spec.ts', 'tests/e2e/snapshots/a11y.spec.ts/x.png'], body: 'E2E-specs: timebox-presets' })
      // the E2E-specs line counts in the style tier too (#684)
      expect(result).toMatchObject({ tier: 'targeted', specs: ['a11y', 'timebox-presets', ...config.design!.specs, ...VISUAL].toSorted() })
    })

    it('leaves a docs plus spec PR in the targeted tier with its smoke set', () => {
      expect(select({ files: ['docs/a.md', 'tests/e2e/a11y.spec.ts'] }).specs).toEqual(expect.arrayContaining([...config.smoke, 'a11y']))
    })

    it('leaves a docs-only PR as skip, and forced runs stay full', () => {
      expect(select({ files: ['docs/a.md'] })).toMatchObject({ tier: 'skip', reason: 'docs-only' })
      expect(select({ files: ['assets/css/dnd.css'], env: { E2E_GATE: 'full' } })).toMatchObject({ tier: 'full', reason: 'E2E_GATE=full' })
    })

    it('never judges a possibly truncated list as style-only', () => {
      const files = Array.from({ length: 100 }, (_, i) => `assets/css/part-${i}.css`)
      expect(select({ files }).tier).toBe('full')
    })
  })

  it('runs the scroll bar specs for a task sheet shell change (#719: #705 went red on main)', () => {
    for (const file of ['components/task/TaskMorphShell.vue', 'utils/sheetPlacement.ts']) {
      expect(select({ files: [file] }).specs, file).toEqual(expect.arrayContaining(['scrollbar-shift', 'scrollbar-gutter']))
    }
  })

  it('runs the Reminders read-only and topic picker specs for a task sheet content change (#868: #867 went red on main)', () => {
    for (const file of ['components/task/TaskDetailContent.vue', 'components/task/TaskDetailNotes.vue', 'components/task/TaskSheetMenu.vue', 'components/task/TaskPropertyRow.vue', 'components/task/TaskMorphShell.vue']) {
      expect(select({ files: [file] }).specs, file).toEqual(expect.arrayContaining(['reminders-source', 'topic-management']))
    }
  })

  it('runs the phone hit areas and the motion guard for task, settings and intro hint files (#822, #823: #818 and #820 went red on main)', () => {
    for (const [file, spec] of [['components/task/TaskDetailMetadata.vue', 'phone-hit-areas'], ['components/board/IntroHintOverlay.vue', 'motion-guard'], ['components/settings/IntroHintsSheet.vue', 'motion-guard']] as const) {
      expect(select({ files: [file] }).specs, file).toContain(spec)
    }
  })

  // #399: PR 397 added the navigation wait bar to app.vue; its gate missed scrollbar-shift, which reads the bar as a moved element
  it('runs the layout-shift spec for the navigation wait bar files', () => {
    for (const file of ['app.vue', 'plugins/route-preload.client.ts']) {
      expect(select({ files: [file] }).specs, file).toEqual(expect.arrayContaining(['scrollbar-shift', 'route-preload', 'statistics-page']))
    }
  })

  // #962: the fast testing mode is gone; the old environment override changes nothing
  it('ignores a leftover KANDO_TESTING_MODE=fast', () => {
    const file = 'utils/middleEllipsis.ts'
    expect(select({ files: [file], env: { KANDO_TESTING_MODE: 'fast' } })).toEqual(select({ files: [file] }))
    expect(select({ files: ['composables/useBoardDndKit.ts'], env: { KANDO_TESTING_MODE: 'fast' } }).tier).toBe('targeted')
  })

  // #971: #969 changed the card width (TaskCard.vue, board.css, main.css) and the gate selected none of the specs that
  // measure card geometry; all went red on main (#972)
  describe('card geometry (#971)', () => {
    const GEOMETRY = ['stack-delete-gap', 'stack-width', 'timebox-progress-chip', 'trash']
    const rule = config.map.find(entry => entry.style && entry.specs.includes('stack-delete-gap'))

    it('is one map rule flagged style, whose specs all exist', () => {
      expect(rule?.area).toContain('#971')
      expect([...rule!.specs].sort()).toEqual(GEOMETRY)
      for (const name of rule!.specs) expect(existingSpecs, name).toContain(name)
    })

    it('selects the geometry specs for the file list of #969', () => {
      const files = ['assets/css/board.css', 'assets/css/main.css', 'components/task/TaskCard.vue', 'tests/e2e/new-card-flow.spec.ts', 'tests/e2e/snapshots/visual-regression.spec.ts/focus-task-card.png']
      expect(select({ files }).specs).toEqual(expect.arrayContaining(GEOMETRY))
      // the same with the card change inside <style> only: still a style-only PR, still the geometry specs
      expect(select({ files, styleOnlyVue: ['components/task/TaskCard.vue'] }).specs).toEqual(expect.arrayContaining(GEOMETRY))
    })

    it('runs them for a CSS-only card change, in the style-only path', () => {
      for (const [files, styleOnlyVue] of [[['assets/css/main.css'], []], [['assets/css/board.css'], []], [['components/task/TaskCard.vue'], ['components/task/TaskCard.vue']]] as const) {
        const result = select({ files: [...files], styleOnlyVue: [...styleOnlyVue] })
        expect(result.tier, files[0]).toBe('targeted')
        expect(result.reason, files[0]).toContain('style rules')
        expect(result.specs, files[0]).toEqual(expect.arrayContaining(GEOMETRY))
      }
    })

    it('leaves an unrelated stylesheet without them', () => {
      const result = select({ files: ['assets/css/app-nav.css'] })
      for (const name of GEOMETRY) expect(result.specs, name).not.toContain(name)
      expect(result.reason).not.toContain('style rules')
    })

    it('selects the gap specs for the deleted-card gap alone', () => {
      expect(select({ files: ['components/task/TaskDeletedGap.vue'] }).specs).toEqual(expect.arrayContaining(['trash', 'stack-delete-gap']))
    })

    it('keeps a style-only change of an unflagged rule to the design scan and the screenshots', () => {
      // assets/css/dnd.css matches risk-area rules (drag-and-drop), none flagged style
      expect(select({ files: ['assets/css/dnd.css'] }).specs).toEqual([...config.design!.specs, ...VISUAL].toSorted())
    })
  })

  it('selects smoke + mapped specs for a data settings component', () => {
    const result = select({ files: ['components/settings/DataBackupList.vue'] })
    expect(result.tier).toBe('targeted')
    expect(result.specs).toEqual([...new Set([...config.smoke, ...config.design!.specs, 'data-settings', 'web-data-transfer'])].sort())
    expect(result.unmapped).toEqual([])
  })

  it('runs the day close and task sheet focus specs for a change to the responsive overlay shell (#555)', () => {
    for (const file of ['components/ui/ResponsiveOverlay.vue', 'composables/useIsDesktop.ts']) {
      const result = select({ files: [file] })
      expect(result.specs).toEqual(expect.arrayContaining(['day-close', 'task-detail-focus', 'task-detail', 'a11y', 'visual-regression']))
    }
  })

  it('unions smoke, the map of every changed file, touched specs and the PR body line', () => {
    const result = select({
      files: ['components/notion/NotionSetup.vue', 'composables/useFeedback.ts', 'tests/e2e/a11y.spec.ts', 'docs/x.md'],
      body: 'Summary\n\nE2E-specs: timebox-presets, text-zoom\nmore text',
    })
    expect(result.tier).toBe('targeted')
    expect(result.specs).toEqual([...new Set([
      ...config.smoke, ...config.design!.specs, 'notion-setup-stepper', 'notion-pagination', 'notion-native-status', 'hover-answer', 'phone-hit-areas', 'feedback', 'feedback-screenshot', 'a11y', 'timebox-presets', 'text-zoom',
    ])].sort())
  })

  it('names an unknown spec of the PR body instead of running it', () => {
    const result = select({ body: 'E2E-specs: data-settings no-such-spec' })
    expect(result.unknown).toEqual(['no-such-spec'])
    expect(result.specs).not.toContain('no-such-spec')
    expect(result.specs).toContain('data-settings')
  })

  it('drops a deleted spec: a touched file whose spec no longer exists runs nothing for it', () => {
    const result = select({ files: ['tests/e2e/gone-spec.spec.ts', 'tests/e2e/a11y.spec.ts'] })
    expect(result.specs).toContain('a11y')
    expect(result.specs).not.toContain('gone-spec')
    expect(result.unmapped).toEqual([])
  })

  it('does not skip a docs-only PR when E2E_GATE=full is set', () => {
    expect(select({ files: ['docs/a.md'], env: { E2E_GATE: 'full' } })).toMatchObject({ tier: 'full', reason: 'E2E_GATE=full' })
  })

  it('never treats a possibly truncated file list as docs-only', () => {
    const docs = Array.from({ length: 100 }, (_, i) => `docs/page-${i}.md`)
    expect(select({ files: docs }).tier).toBe('full')
    expect(select({ files: docs.slice(0, 99) }).tier).toBe('skip')
  })

  it('reports a changed file that matches no map rule, and runs smoke only', () => {
    const result = select({ files: ['utils/not-in-any-rule.ts', 'tests/utils/not-in-any-rule.test.ts'] })
    expect(result.tier).toBe('targeted')
    expect(result.unmapped).toEqual(['utils/not-in-any-rule.ts'])
    expect(result.specs).toEqual([...config.smoke].sort())
  })

  it('does not count unit tests or docs as unmapped', () => {
    expect(select({ files: ['tests/store/tasks.test.ts', 'docs/a.md', 'components/board/Board.vue'] }).unmapped).toEqual([])
  })

  it('gives the same targeted key regardless of file order', () => {
    const files = ['components/notion/NotionSetup.vue', 'composables/useFeedback.ts']
    expect(select({ files }).key).toBe(select({ files: [...files].reverse() }).key)
  })
})

const sfc = (template: string, script: string, style: string) =>
  `<template>\n${template}\n</template>\n\n<script setup lang="ts">\n${script}\n</script>\n\n<style scoped>\n${style}\n</style>\n`

// #1243: a throwaway `tmp-*.spec.ts` (gitignored, never in a PR) must not trip the content guards below, which read every
// spec in the checkout (a tmp spec with a 390 viewport and a `/ui` visit failed 8 of them).
describe('throwaway tmp specs (#1243)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kando-tmp-specs-'))
  mkdirSync(join(dir, 'tests/e2e/helpers'), { recursive: true })
  for (const name of ['smoke', 'tmp-shot', 'tmpl-x', 'a-tmp-x']) writeFileSync(join(dir, `tests/e2e/${name}.spec.ts`), "test('x', () => {})\n")
  writeFileSync(join(dir, 'tests/e2e/helpers/tmp-helper.ts'), 'export const a = 1\n')

  it('leaves tmp-*.spec.ts out of listSpecs and keeps look-alikes', () => {
    expect(listSpecs(dir)).toEqual(['a-tmp-x', 'smoke', 'tmpl-x'])
  })

  it('leaves tmp-*.spec.ts out of readE2eSources, helpers stay', () => {
    expect(Object.keys(readE2eSources(dir)).sort()).toEqual(['tests/e2e/a-tmp-x.spec.ts', 'tests/e2e/helpers/tmp-helper.ts', 'tests/e2e/smoke.spec.ts', 'tests/e2e/tmpl-x.spec.ts'])
    rmSync(dir, { recursive: true, force: true })
  })
})

describe('specs that broke on main without the gate selecting them (#317)', () => {
  const pick = (files: string[]) =>
    selectE2e({
      files, body: '', env: {}, config, existingSpecs,
      isStyleOnlyVueFile: () => ({ styleOnly: false, failed: false }),
      specsImportingHelper: helpers => specsImportingHelpers(helpers, e2eSources),
      changedStrings: () => ({ strings: [], failed: [] }),
      specsMentioning: () => [],
    }).specs

  it.each([
    // #312: the timer's 10 s checkpoint (#286) moved what a card has stored; add-task-slot reads it after a save
    ['composables/useTaskTimerDriver.ts', 'add-task-slot'],
    ['lib/liveTime.ts', 'add-task-slot'],
    // #290: the task sheet re-centres the app bar; scrollbar-shift watches every element for horizontal moves
    ['assets/css/board-focus-overlay.css', 'scrollbar-shift'],
    ['components/nav/AppNav.vue', 'scrollbar-shift'],
  ])('%s selects %s', (file, spec) => {
    expect(pick([file, 'tests/store/tasks.test.ts'])).toContain(spec)
  })
})

// #955: a PR into the sprint integration branch `next` gets the light sprint tier; a PR into `main` exactly the tiers above.
describe('selectE2e sprint tier (#955, #1159)', () => {
  const gate = (input: { files: string[] | null, base?: string, body?: string, env?: Record<string, string>, styleOnlyVue?: string[], strings?: string[], sources?: Record<string, string> }) =>
    selectE2e({
      files: input.files,
      body: input.body,
      env: input.env,
      base: input.base,
      config,
      existingSpecs,
      isStyleOnlyVueFile: file => ({ styleOnly: (input.styleOnlyVue ?? []).includes(file), failed: false }),
      specsImportingHelper: helpers => specsImportingHelpers(helpers, e2eSources),
      changedStrings: () => ({ strings: input.strings ?? ['Offen'], failed: [] }),
      specsMentioning: strings => specsMentioning(strings, input.sources ?? e2eSources),
    })
  const risky = ['store/tasks.ts', 'components/board/ColumnDropZone.vue', 'tests/e2e/day-close.spec.ts']

  it('runs the smoke set, the mapped, touched and named specs for a PR into next, measured like a PR into main (#1159)', () => {
    const decision = gate({ files: risky, base: 'next', body: 'E2E-specs: task-detail nonexistent\n' })
    expect(decision.tier).toBe('sprint')
    expect(decision.specs).toEqual(expect.arrayContaining([...config.smoke, 'day-close', 'task-detail']))
    expect(decision.specs.length).toBeGreaterThan(config.smoke.length)
    expect(decision.unknown).toEqual(['nonexistent'])
    expect(decision.unmapped).toEqual([])
    expect(config).not.toHaveProperty('sprint')
  })

  // D2 of #1159: the sprint selection is the main selection minus the specs the sprint defers (rendered scan, ARIA snapshots, screenshots)
  it('selects what a PR into main selects, minus the design and visual specs a map rule, the label/testid match or the doc-block path would add', () => {
    const deferred = new Set([...config.design!.specs, ...config.visual!.specs].filter(name => !config.docBlock!.specs.includes(name)))
    const withoutExtras = { ...config, design: undefined, visual: undefined, docBlock: undefined }
    const main = (files: string[], body?: string) => selectE2e({
      files,
      body,
      config: withoutExtras,
      existingSpecs,
      specsImportingHelper: helpers => specsImportingHelpers(helpers, e2eSources),
      changedStrings: () => ({ strings: ['Offen'], failed: [] }),
      specsMentioning: strings => specsMentioning(strings, e2eSources),
    })
    for (const files of [risky, ['components/board/ColumnDropZone.vue'], ['components/task/TaskCard.vue', 'composables/useTopicEditor.ts'], ['tests/e2e/helpers/seed.ts']]) {
      const sprint = gate({ files, base: 'next', body: 'E2E-specs: task-detail\n' })
      const same = main(files, 'E2E-specs: task-detail\n')
      expect(sprint.tier).toBe('sprint')
      // nothing is added, and only deferred specs are taken away
      expect(sprint.specs.filter(name => !same.specs.includes(name)), files.join(' ')).toEqual([])
      expect(same.specs.filter(name => !sprint.specs.includes(name)).filter(name => !deferred.has(name)), files.join(' ')).toEqual([])
      // the label/testid match defers them too (#1264)
      expect(sprint.byText).toEqual(same.byText.filter(name => !deferred.has(name)))
      expect(sprint.unmapped).toEqual(same.unmapped)
    }
  })

  it('leaves out the deferred specs that a map rule names, keeps the behaviour specs of the same rule, and honours a touched or named one', () => {
    const none = { strings: [] as string[] }
    // components/task/** and AppShell name screenshot and rendered-scan specs in the map (the review of #1223)
    const card = ['components/task/TaskCard.vue']
    expect(select({ files: card }).specs).toContain('visual-regression')
    expect(gate({ files: card, base: 'next', ...none }).specs).not.toContain('visual-regression')
    const shell = ['components/AppShell.vue']
    expect(select({ files: shell }).specs).toEqual(expect.arrayContaining(['design-detect', 'state-structure']))
    expect(gate({ files: shell, base: 'next', ...none }).specs).not.toContain('design-detect')
    expect(gate({ files: shell, base: 'next', ...none }).specs).not.toContain('state-structure')
    // a spec the rule names that is no screenshot or scan stays: hover-answer asserts the hover answer of a kit primitive
    expect(gate({ files: ['components/ui/KdButton.vue'], base: 'next', ...none }).specs).toContain('hover-answer')
    // ui-catalog tests the /ui page: its own files and the button theme still select it (review round 2 of #1223)
    for (const file of ['pages/ui.vue', 'app.config.ts']) expect(gate({ files: [file], base: 'next', ...none }).specs, file).toContain('ui-catalog')
    // a touched spec, a baseline's owner and the E2E-specs line still run it
    expect(gate({ files: [...card, 'tests/e2e/visual-regression.spec.ts'], base: 'next', ...none }).specs).toContain('visual-regression')
    expect(gate({ files: card, base: 'next', body: 'E2E-specs: visual-regression\n', ...none }).specs).toContain('visual-regression')
    expect(gate({ files: ['tests/e2e/snapshots/visual-regression.spec.ts/board.png'], base: 'next', ...none }).specs).toEqual(['visual-regression'])
  })

  it('selects the specs that name a label or test id the PR changed (#525), measured against next (#1159)', () => {
    const decision = gate({ files: ['i18n/locales/de.json'], base: 'next' })
    expect(decision.tier).toBe('sprint')
    expect(decision.byText.length).toBeGreaterThan(0)
    expect(decision.specs).toEqual(expect.arrayContaining(decision.byText))
  })

  // #1264: the text match must not bring back the specs the sprint defers (D2 of #1159); the targeted tier keeps them
  it('leaves the deferred design and visual specs out of the label/testid match in the sprint tier, keeps the others and the targeted tier', () => {
    const files = ['components/board/ColumnDropZone.vue']
    const strings = ['new-day-note']
    // an inline fixture, so the test does not follow the contents of the real specs
    const sources = {
      'tests/e2e/visual-regression.spec.ts': "getByTestId('new-day-note') getByTestId('board-focus-overlay')",
      'tests/e2e/design-detect.spec.ts': "getByTestId('new-day-note')",
      'tests/e2e/state-structure.spec.ts': "getByTestId('new-day-note')",
      'tests/e2e/new-day-recap.spec.ts': "getByTestId('new-day-note')",
      'tests/e2e/day-close.spec.ts': "getByTestId('new-day-note')",
    }
    const sprint = gate({ files, base: 'next', strings, sources })
    // the sources of the string name deferred specs and behaviour specs alike
    expect(sprint.byText).toEqual(expect.arrayContaining(['new-day-recap', 'day-close']))
    for (const name of ['visual-regression', 'design-detect', 'state-structure']) {
      expect(sprint.byText, name).not.toContain(name)
      expect(sprint.specs, name).not.toContain(name)
    }
    expect(sprint.specs).toEqual(expect.arrayContaining(sprint.byText))
    expect(sprint.reason).toContain('label/testid match')
    // a touched, named or baseline-owning deferred spec still runs
    expect(gate({ files: [...files, 'tests/e2e/visual-regression.spec.ts'], base: 'next', strings, sources }).specs).toContain('visual-regression')
    expect(gate({ files, base: 'next', strings, sources, body: 'E2E-specs: visual-regression\n' }).specs).toContain('visual-regression')
    // only a deferred spec names the string: nothing is added and no label/testid match is reported
    const onlyDeferred = gate({ files, base: 'next', strings: ['board-focus-overlay'], sources })
    expect(onlyDeferred.byText).toEqual([])
    expect(onlyDeferred.specs).not.toContain('visual-regression')
    expect(onlyDeferred.reason).not.toContain('label/testid match')
    // a PR into main is not deferred: the text match selects the screenshot spec
    const main = selectE2e({
      files,
      config,
      existingSpecs,
      specsImportingHelper: helpers => specsImportingHelpers(helpers, e2eSources),
      changedStrings: () => ({ strings, failed: [] }),
      specsMentioning: names => specsMentioning(names, sources),
    })
    expect(main.tier).toBe('targeted')
    expect(main.byText).toEqual(expect.arrayContaining(['visual-regression', 'design-detect', 'state-structure']))
    expect(main.specs).toContain('visual-regression')
  })

  // The six specs that went red on `next` unseen in the run for #1129 to #1139 (#1159): the files of the merged sprint PRs, as the gate reads them
  it('selects every spec that escaped the old sprint tier from the files of the merged sprint PRs', () => {
    const { _source: _, ...prs } = JSON.parse(readFileSync(resolve(root, 'tests/fixtures/e2e-gate/sprint-prs.json'), 'utf8')) as Record<string, string[] | string>
    const selected = new Set<string>()
    for (const files of Object.values(prs) as string[][]) for (const name of gate({ files, base: 'next' }).specs) selected.add(name)
    for (const name of ['phone-hit-areas', 'grouped-dnd', 'source-icon-footer', 'mixed-board-requirements', 'notion-stub-sync', 'timebox-nudge']) expect(selected.has(name), name).toBe(true)
  })

  it('runs only touched and named specs for a style-only PR into next, none when there are none', () => {
    expect(gate({ files: ['assets/css/board.css'], base: 'next' }).tier).toBe('style')
    // a changed baseline selects its spec in every tier (#684), the sprint tier included (review of PR #960)
    expect(gate({ files: ['tests/e2e/snapshots/visual-regression.spec.ts/board.png'], base: 'next' })).toMatchObject({ tier: 'sprint', specs: ['visual-regression'] })
    expect(gate({ files: ['components/board/ColumnDropZone.vue'], base: 'next', styleOnlyVue: ['components/board/ColumnDropZone.vue'], body: 'E2E-specs: smoke\n' })).toMatchObject({ tier: 'sprint', specs: ['smoke'] })
  })

  it('keeps docs-only skip, E2E_GATE=full and the unresolved-list fallback for a PR into next', () => {
    expect(gate({ files: ['docs/a.md', 'tests/store/x.test.ts'], base: 'next' }).tier).toBe('skip')
    expect(gate({ files: risky, base: 'next', env: { E2E_GATE: 'full' } }).tier).toBe('full')
    expect(gate({ files: null, base: 'next' }).tier).toBe('full')
  })

  it('decides a PR into main (or with no base) with the full tiers', () => {
    const before = gate({ files: risky, body: 'E2E-specs: task-detail\n' })
    expect(before.tier).toBe('targeted')
    expect(gate({ files: risky, base: 'main', body: 'E2E-specs: task-detail\n' })).toEqual(before)
    expect(before.specs.length).toBeGreaterThan(5)
    expect(before.specs).toEqual(expect.arrayContaining([...config.smoke, 'day-close', 'task-detail']))
  })

  it('runs no map rule for a style-only PR into next, the style-flagged card geometry rule included (#971)', () => {
    expect(gate({ files: ['assets/css/main.css'], base: 'next' }).tier).toBe('style')
    const card = { files: ['components/task/TaskCard.vue'], base: 'next' }
    expect(gate({ ...card, styleOnlyVue: card.files })).toMatchObject({ tier: 'style', specs: [] })
    // a code change of the same file is a mapped change (#1159)
    expect(gate(card)).toMatchObject({ tier: 'sprint', specs: expect.arrayContaining(config.smoke) })
  })
})

// `risk: true` marks the rules of the profile's risk areas (documentation since the fast tier is gone, #962)
describe('risk flags in e2e-gate.json (#693)', () => {
  const flagged = (config.map as { risk?: boolean, paths: string[] }[]).filter(rule => rule.risk)
  const covers = (file: string) => flagged.some(rule => rule.paths.some(glob => matchesGlob(file, glob)))

  it('flags the profile risk areas: stores, sync, integrations, server routes, drag-and-drop, persistence, snapshots, the gate', () => {
    for (const file of [
      'store/tasks.ts', 'composables/useTaskSync.ts', 'integrations/NotionIntegration.ts', 'server/api/notion/tasks.get.ts', 'composables/useBoardDndKit.ts',
      'lib/dataStorage.ts', 'src-tauri/src/data_file.rs', 'tests/e2e/snapshots/x.png', 'scripts/e2e-gate.mjs', '.claude/hooks/e2e-gate.json',
    ]) expect(covers(file), file).toBe(true)
  })

  it('flags native mobile (#1313): the scripts and configs are mapped, not unmapped, and add no spec beyond smoke', () => {
    const files = ['scripts/ios-build.sh', 'scripts/android-build.sh', 'scripts/touch.mjs', 'scripts/devices-deploy.mjs', 'src-tauri/src/ios_scroll.rs', 'src-tauri/tauri.android.conf.json', 'assets/css/eink.css']
    for (const file of files) expect(covers(file), file).toBe(true)
    // a script next to a file that a spec can reach keeps the smoke floor (#1316 skips only script-only diffs)
    for (const file of ['scripts/ios-build.sh', 'scripts/android-build.sh', 'scripts/touch.mjs', 'scripts/devices-deploy.mjs']) {
      expect(select({ files: [file, 'package.json'] }), file).toMatchObject({ tier: 'targeted', unmapped: [] })
    }
    // a Rust file keeps the desktop-shell rule's specs next to smoke (the rules union)
    expect(select({ files: ['src-tauri/src/ios_scroll.rs'] }).specs).toEqual(expect.arrayContaining([...config.smoke, 'native-menu']))
  })

  it('leaves page and component areas unflagged', () => {
    for (const file of ['components/trash/TrashList.vue', 'composables/useTopicEditor.ts', 'pages/settings/index.vue']) expect(covers(file), file).toBe(false)
  })
})

describe('inert native-mobile scripts (#1316)', () => {
  const inertFiles = [
    'scripts/ios-build.sh', 'scripts/ios-env.sh', 'scripts/ios-pick-simulator.awk', 'scripts/ios-scrollviews-table.awk', 'scripts/android-build.sh',
    'scripts/android-release.mjs', 'scripts/touch.mjs', 'scripts/touch/core.mjs', 'scripts/devices-deploy.mjs', 'scripts/devices-deploy/core.mjs',
  ]

  it('skips a diff of native-mobile scripts alone: no spec, no args', () => {
    for (const file of inertFiles) expect(select({ files: [file] }), file).toMatchObject({ tier: 'skip', specs: [], unmapped: [], reason: expect.stringMatching(/^inert: /) })
    expect(select({ files: inertFiles })).toMatchObject({ tier: 'skip', specs: [] })
  })

  it('skips inert files next to docs, unit tests and the AI bench; a pure docs diff keeps its reason', () => {
    expect(select({ files: ['scripts/ios-build.sh', 'docs/a.md', 'tests/scripts/ios-pick-simulator.test.ts', 'ai/src/evals.py'] }).tier).toBe('skip')
    expect(select({ files: ['docs/a.md'] })).toMatchObject({ tier: 'skip', reason: 'docs-only' })
  })

  it('keeps the selection when one file outside the skippable sets is in the diff', () => {
    for (const other of ['package.json', 'src-tauri/src/ios_scroll.rs', 'scripts/release/android.mjs', 'scripts/e2e-gate.mjs', 'assets/css/eink.css', 'components/trash/TrashList.vue']) {
      expect(select({ files: ['scripts/ios-build.sh', other] }).tier, other).not.toBe('skip')
    }
    expect(select({ files: ['scripts/ios-build.sh', 'tests/e2e/smoke.spec.ts'] })).toMatchObject({ tier: 'targeted' })
    expect(select({ files: ['scripts/ios-build.sh', 'scripts/release/android.mjs'] })).toMatchObject({ tier: 'targeted', specs: [...config.smoke].sort() })
  })

  it('lets E2E_GATE=full, an unresolved list and a truncated list win over the skip', () => {
    expect(select({ files: ['scripts/ios-build.sh'], env: { E2E_GATE: 'full' } }).tier).toBe('full')
    expect(select({ files: null }).tier).toBe('full')
    const many = Array.from({ length: 100 }, (_, i) => `scripts/ios-x${i}.sh`)
    expect(select({ files: many }).tier).toBe('full')
    expect(select({ files: many, filesComplete: true }).tier).toBe('skip')
  })

  it('skips in a PR into the sprint branch too', () => {
    const result = selectE2e({ files: ['scripts/android-build.sh'], config, existingSpecs, base: 'next' })
    expect(result).toMatchObject({ tier: 'skip', specs: [] })
  })

  it('names only files no E2E spec, helper or runner drives', () => {
    const literal = (glob: string) => glob.replace(/\*+$/, '').replace(/\*$/, '')
    const needles = (config.inert?.paths ?? []).map(literal).map(text => text.replace(/^scripts\//, ''))
    expect(needles.length).toBeGreaterThan(0)
    for (const [path, text] of Object.entries(e2eSources)) {
      for (const needle of needles) expect(text, `${path} names ${needle}`).not.toContain(`scripts/${needle}`)
    }
    // the E2E runners and the Playwright globals live below scripts/, check them as well
    for (const runner of ['scripts/e2e-run.mjs', 'scripts/e2e-server.mjs', 'scripts/e2e-linux.mjs', 'scripts/e2e-gate.mjs', 'nuxt.config.ts']) {
      const text = readFileSync(resolve(root, runner), 'utf8')
      for (const needle of needles) expect(text, `${runner} names ${needle}`).not.toContain(`scripts/${needle}`)
    }
  })

  it('is not part of any E2E-driven map rule: the risk flag of the native mobile rule stays', () => {
    expect(config.map.some(rule => rule.risk && rule.paths.some(glob => matchesGlob('scripts/ios-build.sh', glob)))).toBe(true)
  })
})

describe('isStyleOnlyVue', () => {
  const base = sfc('  <div class="a">x</div>', 'const n = 1', '.a { color: red; }')

  it('accepts changes inside the <style> block, including a new rule and a changed tag', () => {
    expect(isStyleOnlyVue(base, sfc('  <div class="a">x</div>', 'const n = 1', '.a { color: blue; }\n.b { margin: 0; }'))).toBe(true)
    expect(isStyleOnlyVue(base, base.replace('<style scoped>', '<style scoped lang="scss">'))).toBe(true)
  })

  it('rejects a comment-only edit in <script> or <template> (accepted false negative)', () => {
    expect(isStyleOnlyVue(base, base.replace('const n = 1', '// note\nconst n = 1'))).toBe(false)
    expect(isStyleOnlyVue(base, base.replace('const n = 1', '/* note */\nconst n = 1'))).toBe(false)
    expect(isStyleOnlyVue(base, base.replace('<div class="a">', '<!-- note -->\n  <div class="a">'))).toBe(false)
  })

  it('rejects a <template> change', () => {
    expect(isStyleOnlyVue(base, sfc('  <div class="a b">x</div>', 'const n = 1', '.a { color: red; }'))).toBe(false)
  })

  it('rejects a <script> change, also next to a style change', () => {
    expect(isStyleOnlyVue(base, sfc('  <div class="a">x</div>', 'const n = 2', '.a { color: blue; }'))).toBe(false)
  })

  it('rejects a comment that shares its line with code, and code turned into a comment', () => {
    expect(isStyleOnlyVue(base, base.replace('const n = 1', 'const n = 1 // now two'))).toBe(false)
    expect(isStyleOnlyVue(base, base.replace('const n = 1', '// const n = 1'))).toBe(false)
  })

  it('does not hide template-literal lines behind a block comment or an odd backtick', () => {
    const script = (body: string) => sfc('  <div>x</div>', `${body}\nconst z = \``, '')
    expect(isStyleOnlyVue(script('/* x */ const s = `\n// a\n`'), script('/* x */ const s = `\n// b\n`'))).toBe(false)
    expect(isStyleOnlyVue(script('const q = \'`\'\nconst s = `\n// a\n`'), script('const q = \'`\'\nconst s = `\n// b\n`'))).toBe(false)
  })

  it('falls back to not style-only when a style or script tag does not start its line', () => {
    const inline = (css: string) => `<template><style>${css}</style></template>\n<script setup>const n = 1</script>\n`
    expect(isStyleOnlyVue(inline('.a{}'), inline('.b{}'))).toBe(false)
    const oneLine = (n: number) => `<template><div>x</div></template><script setup lang="ts">const n = ${n}</script>\n<style>.a{}</style>\n`
    expect(isStyleOnlyVue(oneLine(1), oneLine(2))).toBe(false)
    const openTail = (n: number) => `<style>.a { color: red; }\n</style>\n<template><b>${n}</b></template>\n`
    expect(isStyleOnlyVue(openTail(1), openTail(2))).toBe(false)
    const tail = (n: number) => `<style>\n.a {}\n</style><template><b>${n}</b></template>\n`
    expect(isStyleOnlyVue(tail(1), tail(2))).toBe(false)
    const sameLine = (n: number) => `<style>.a {}</style><template><b>${n}</b></template>\n`
    expect(isStyleOnlyVue(sameLine(1), sameLine(2))).toBe(false)
  })

  it('rejects an added file with markup and accepts an added file with a style block only', () => {
    expect(isStyleOnlyVue('', base)).toBe(false)
    expect(isStyleOnlyVue('', '<style>\n.a {}\n</style>\n')).toBe(true)
  })
})

describe('vueChangeKind (the leading doc block, #1207)', () => {
  const doc = (usage: string) => `<!--\n@component Demo\n@usage\n- ${usage}\n-->\n\n`
  const file = (usage: string, template = '  <div class="a">x</div>', script = 'const n = 1', style = '.a { color: red; }') => doc(usage) + sfc(template, script, style)
  const base = file('one')

  it('calls a change inside the leading doc block "doc", also when the block is added or removed', () => {
    expect(vueChangeKind(base, file('two'))).toBe('doc')
    expect(vueChangeKind(base, sfc('  <div class="a">x</div>', 'const n = 1', '.a { color: red; }'))).toBe('doc')
    expect(vueChangeKind(sfc('  <div class="a">x</div>', 'const n = 1', '.a { color: red; }'), base)).toBe('doc')
  })

  it('keeps a style change "style", with or without a doc change next to it, and identical files "style" as before', () => {
    expect(vueChangeKind(base, file('one', undefined, undefined, '.a { color: blue; }'))).toBe('style')
    expect(vueChangeKind(base, file('two', undefined, undefined, '.a { color: blue; }'))).toBe('style')
    expect(vueChangeKind(base, base)).toBe('style')
    expect(vueChangeKind('', '')).toBe('style')
  })

  it('calls any <script> or <template> change "code", a comment there included, also next to a doc change', () => {
    expect(vueChangeKind(base, file('one', undefined, 'const n = 2'))).toBe('code')
    expect(vueChangeKind(base, file('two', '  <div class="a b">x</div>'))).toBe('code')
    expect(vueChangeKind(base, file('one', '  <!-- note -->\n  <div class="a">x</div>'))).toBe('code')
    expect(vueChangeKind(base, file('one', undefined, '// note\nconst n = 1'))).toBe('code')
    expect(vueChangeKind('', base)).toBe('code')
  })

  it('docBlockChanged tells a doc change from a style change on its own', () => {
    expect(docBlockChanged(base, file('two'))).toBe(true)
    expect(docBlockChanged(base, file('two', undefined, undefined, '.a { color: blue; }'))).toBe(true)
    expect(docBlockChanged(base, file('one', undefined, undefined, '.a { color: blue; }'))).toBe(false)
    expect(docBlockChanged(base, base)).toBe(false)
  })

  it('treats only the first comment of the file as the doc block', () => {
    const second = (text: string) => `${doc('one')}<!-- second -->\n${sfc(text, 'const n = 1', '')}`
    expect(vueChangeKind(second('a'), second('b'))).toBe('code')
    expect(vueChangeKind(base, base.replace('<template>', '<!-- second -->\n<template>'))).toBe('code')
  })

  it('never says "doc" for a block it cannot bound: unterminated, text after the closing line, an inline tag', () => {
    const open = (text: string) => `<!--\n@usage\n- ${text}\n` + sfc('  <div>x</div>', 'const n = 1', '')
    expect(vueChangeKind(open('a'), open('b'))).toBe('code')
    const tail = (text: string) => `<!--\n@usage\n- ${text}\n--> <template><b>${text}</b></template>\n`
    expect(vueChangeKind(tail('a'), tail('b'))).toBe('code')
    const inline = (text: string) => `<!-- ${text} --><template><div>x</div></template>\n<style>.a{}</style>\n`
    expect(vueChangeKind(inline('a'), inline('b'))).toBe('code')
    const tag = (text: string) => `<!--\n- ${text}\n-->\n<template><style>.a{}</style></template>\n`
    expect(vueChangeKind(tag('a'), tag('b'))).toBe('code')
  })

  it('ends the block at the first closing line, so text after it counts as code', () => {
    const early = (text: string) => `<!--\n@usage\n- x --> ${text}\n-->\n` + sfc('  <div>x</div>', 'const n = 1', '')
    expect(vueChangeKind(early('a'), early('b'))).toBe('code')
  })
})

describe('selectE2e with doc-block-only .vue files (#1207)', () => {
  const docVue = (...files: string[]) => (file: string) => ({ styleOnly: false, docOnly: files.includes(file), failed: false })
  const gate = (files: string[], files_?: string[], extra: Partial<Parameters<typeof selectE2e>[0]> = {}) =>
    selectE2e({ files, config, existingSpecs, isStyleOnlyVueFile: docVue(...(files_ ?? files)), specsImportingHelper: helpers => specsImportingHelpers(helpers, e2eSources), ...extra })
  const docSpecs = ['hover-answer', 'ui-catalog', 'ui-shell']

  it('names only existing specs under docBlock', () => {
    expect(config.docBlock?.specs).toEqual(docSpecs)
    for (const name of config.docBlock!.specs) expect(existingSpecs).toContain(name)
  })

  it('lists every spec that visits the /ui page, which renders the doc blocks (review of #1212)', () => {
    const visitsUi = Object.entries(e2eSources)
      .filter(([path, source]) => path.endsWith('.spec.ts') && /goto\(\s*[`'"]\/ui[?`'"/]/.test(source))
      .map(([path]) => path.replace(/^tests\/e2e\//, '').replace(/\.spec\.ts$/, ''))
    expect(visitsUi).toEqual(expect.arrayContaining(['hover-answer', 'ui-catalog', 'ui-shell']))
    for (const name of visitsUi) expect(config.docBlock!.specs).toContain(name)
  })

  it('runs only the doc-block specs for a PR of doc-block-only components, not the design scan, screenshots or geometry', () => {
    const files = ['components/board/TaskCard.vue', 'components/task/TaskStack.vue', 'components/ui/Foo.vue']
    const result = gate(files)
    expect(result).toMatchObject({ tier: 'targeted', specs: docSpecs, reason: 'style-only + doc block' })
    expect(result.specs).not.toContain('design-detect')
    expect(result.specs).not.toContain('visual-regression')
  })

  it('adds docs, touched specs and the E2E-specs line to the doc-block specs', () => {
    const result = gate(['components/board/TaskCard.vue', 'docs/a.md', 'tests/e2e/day-close.spec.ts'], undefined, { body: 'E2E-specs: task-detail' })
    expect(result.specs).toEqual(['day-close', 'task-detail', ...docSpecs].toSorted())
  })

  it('also runs the doc-block specs for a file whose doc block and <style> both changed (review of #1212)', () => {
    const result = selectE2e({
      files: ['components/board/TaskCard.vue'], config, existingSpecs,
      isStyleOnlyVueFile: () => ({ styleOnly: true, docOnly: false, docChanged: true, failed: false }),
    })
    expect(result.tier).toBe('targeted')
    expect(result.specs).toEqual(expect.arrayContaining([...docSpecs, ...VISUAL]))
    const styleOnly = selectE2e({ files: ['components/board/TaskCard.vue'], config, existingSpecs, isStyleOnlyVueFile: () => ({ styleOnly: true, docOnly: false, failed: false }) })
    expect(styleOnly.specs).not.toContain('ui-shell')
  })

  it('reports a failed judgement of a doc candidate even when the PR also changes code (review of #1212)', () => {
    const result = selectE2e({ files: ['store/tasks.ts', 'components/board/TaskCard.vue'], config, existingSpecs, isStyleOnlyVueFile: () => ({ styleOnly: false, docOnly: false, failed: true }) })
    expect(result.reason).toContain('style judge failed: components/board/TaskCard.vue')
  })

  it('keeps the doc-block specs next to a style change in another file, which still runs the design scan and screenshots', () => {
    const result = selectE2e({
      files: ['components/board/TaskCard.vue', 'components/task/TaskStack.vue'], config, existingSpecs,
      isStyleOnlyVueFile: file => ({ styleOnly: file === 'components/task/TaskStack.vue', docOnly: file === 'components/board/TaskCard.vue', failed: false }),
    })
    expect(result.tier).toBe('targeted')
    expect(result.specs).toEqual(expect.arrayContaining([...docSpecs, ...config.design!.specs, ...VISUAL]))
    expect(result.specs.length).toBeLessThan(existingSpecs.length / 4)
  })

  it('does not let doc-block files pull the component map rules into a PR that also changes code', () => {
    const withCode = gate(['store/tasks.ts', 'components/board/TaskCard.vue'], ['components/board/TaskCard.vue'])
    const codeOnly = gate(['store/tasks.ts'], [])
    expect(withCode.specs).toEqual([...new Set([...codeOnly.specs, ...docSpecs])].toSorted())
    const sweep = gate(['components/board/TaskCard.vue', 'components/task/TaskStack.vue', 'components/board/ColumnDropZone.vue', 'catalog/board/Foo.catalog.ts'], ['components/board/TaskCard.vue', 'components/task/TaskStack.vue', 'components/board/ColumnDropZone.vue'])
    expect(sweep.tier).toBe('targeted')
    expect(sweep.specs.toSorted()).toEqual([...new Set([...config.smoke, ...docSpecs, 'a11y'])].toSorted())
    expect(sweep.unmapped).toEqual([])
  })

  it('treats a changed .vue that is not doc-only as before, and ignores the verdict when the config has no docBlock', () => {
    const files = ['components/board/ColumnDropZone.vue']
    expect(gate(files, []).specs.length).toBeGreaterThan(10)
    const bare = { ...config, docBlock: undefined }
    expect(selectE2e({ files, config: bare, existingSpecs, isStyleOnlyVueFile: docVue(...files) }).specs.length).toBeGreaterThan(10)
  })

  it('still skips a docs-only PR and lets E2E_GATE=full and a truncated list win', () => {
    expect(gate(['docs/a.md'], []).tier).toBe('skip')
    expect(gate(['components/board/TaskCard.vue'], undefined, { env: { E2E_GATE: 'full' } }).tier).toBe('full')
    expect(gate(Array.from({ length: 100 }, (_, i) => `components/c${i}.vue`)).tier).toBe('full')
  })

  it('counts a doc-block-only file as style-only in the sprint tier', () => {
    const result = gate(['components/board/TaskCard.vue'], undefined, { base: 'next' })
    expect(result.tier).toBe('style')
    expect(gate(['components/board/TaskCard.vue'], undefined, { base: 'next', body: 'E2E-specs: smoke' })).toMatchObject({ tier: 'sprint', specs: ['smoke'] })
  })

  it('judges real git history: a doc-block sweep with a catalog label change selects a handful of specs, not the suite (#1206)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kando-gate-doc-'))
    const git = (...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' }).trim()
    const block = (usage: string) => `<!--\n@component Demo\n@usage\n- ${usage}\n-->\n\n`
    const body = sfc('  <div>x</div>', 'const n = 1', '.a { color: red; }')
    const names = Array.from({ length: 40 }, (_, i) => `components/ui/Demo${i}.vue`)
    mkdirSync(join(dir, 'components/ui'), { recursive: true })
    mkdirSync(join(dir, 'catalog/action'), { recursive: true })
    for (const name of names) writeFileSync(join(dir, name), block('one') + body)
    writeFileSync(join(dir, 'catalog/action/Demo.catalog.ts'), "export default { case: 'a' }\n")
    git('init', '-q', '-b', 'main')
    git('add', '-A')
    git('commit', '-q', '-m', 'base')
    git('checkout', '-q', '-b', 'pr')
    for (const name of names) writeFileSync(join(dir, name), block('two') + body)
    writeFileSync(join(dir, 'catalog/action/Demo.catalog.ts'), "export default { case: 'b' }\n")
    git('add', '-A')
    git('commit', '-q', '-m', 'doc sweep')
    const files = [...names, 'catalog/action/Demo.catalog.ts']
    const real = selectE2e({ files, config, existingSpecs, isStyleOnlyVueFile: vueStyleJudge('main', git('rev-parse', 'HEAD'), dir) })
    rmSync(dir, { recursive: true, force: true })
    expect(real.tier).toBe('targeted')
    expect(real.specs.toSorted()).toEqual([...new Set([...config.smoke, ...docSpecs, 'a11y'])].toSorted())
    expect(real.specs.length).toBeLessThan(existingSpecs.length / 4)
  })

  it('reports docChanged from the git judge for a doc plus style change', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kando-gate-doc-'))
    const git = (...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' }).trim()
    mkdirSync(join(dir, 'components'), { recursive: true })
    const text = (usage: string, css: string) => `<!--\n@usage\n- ${usage}\n-->\n\n${sfc('  <div>x</div>', 'const n = 1', css)}`
    writeFileSync(join(dir, 'components/A.vue'), text('one', '.a { color: red; }'))
    git('init', '-q', '-b', 'main')
    git('add', '-A')
    git('commit', '-q', '-m', 'base')
    git('checkout', '-q', '-b', 'pr')
    writeFileSync(join(dir, 'components/A.vue'), text('two', '.a { color: blue; }'))
    git('commit', '-q', '-am', 'both')
    const verdict = vueStyleJudge('main', git('rev-parse', 'HEAD'), dir)('components/A.vue')
    rmSync(dir, { recursive: true, force: true })
    expect(verdict).toEqual({ styleOnly: true, docOnly: false, docChanged: true, failed: false })
  })
})

describe('vueStyleJudge (diff against the merge base)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'kando-gate-'))
  const git = (...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' }).trim()
  const base = sfc('  <div>x</div>', 'const n = 1', '.a { color: red; }')
  const commit = (file: string, text: string, message: string) => {
    mkdirSync(join(dir, 'components'), { recursive: true })
    writeFileSync(join(dir, file), text)
    git('add', '-A')
    git('commit', '-q', '-m', message)
    return git('rev-parse', 'HEAD')
  }

  it('compares the head with the merge base, not with the tip of the base branch', () => {
    git('init', '-q', '-b', 'main')
    commit('components/A.vue', base, 'base')
    commit('components/B.vue', base, 'b')
    git('checkout', '-q', '-b', 'pr', 'HEAD~1')
    commit('components/A.vue', base.replace('red', 'blue'), 'style')
    const styleHead = git('rev-parse', 'HEAD')
    commit('components/B.vue', base.replace('const n = 1', 'const n = 2'), 'script')
    const scriptHead = git('rev-parse', 'HEAD')
    git('checkout', '-q', 'main')
    commit('components/C.vue', base, 'main moves on') // not part of the PR

    const atStyle = vueStyleJudge('main', styleHead, dir)
    expect(atStyle('components/A.vue').styleOnly).toBe(true)
    const atScript = vueStyleJudge('main', scriptHead, dir)
    expect(atScript('components/A.vue').styleOnly).toBe(true)
    expect(atScript('components/B.vue').styleOnly).toBe(false)
    rmSync(dir, { recursive: true, force: true })
  })

  it('answers "not style-only" and failed when git cannot tell', () => {
    expect(vueStyleJudge('no-such-branch', 'HEAD', root)('components/Board.vue')).toEqual({ styleOnly: false, docOnly: false, failed: true })
    expect(vueStyleJudge('HEAD', '0123456789012345678901234567890123456789', root)('components/Board.vue')).toEqual({ styleOnly: false, docOnly: false, failed: true })
  })

  it('does not call an absent file a failure', () => {
    expect(vueStyleJudge('HEAD', 'HEAD', root)('components/NoSuchFile.vue')).toEqual({ styleOnly: true, docOnly: false, docChanged: false, failed: false })
  })
})

describe('selectE2e with an unreadable .vue side (#380)', () => {
  const judge = (file: string) => ({ styleOnly: false, failed: file === 'components/Board.vue' })
  const input = { config, existingSpecs, isStyleOnlyVueFile: judge }

  it('names the file whose judgement failed and keeps the tier non-style', () => {
    const result = selectE2e({ ...input, files: ['components/Board.vue'] })
    expect(result.tier).not.toBe('style')
    expect(result.reason).toContain('style judge failed: components/Board.vue')
  })

  it('does not blame the judge for a tier caused by something else', () => {
    expect(selectE2e({ ...input, files: ['components/settings/DataBackupList.vue'] }).reason).toBe('smoke + mapped + touched specs')
    expect(selectE2e({ ...input, files: ['components/task/TaskStack.vue'] }).reason).toBe('smoke + mapped + touched specs')
  })
})

describe('bodySpecNames and parsePr', () => {
  it('reads basenames from E2E-specs lines, tolerating commas, backticks and paths', () => {
    expect(bodySpecNames('x\nE2E-specs: a, `b` tests/e2e/c.spec.ts\n  e2e-specs: d')).toEqual(['a', 'b', 'c', 'd'])
    expect(bodySpecNames('no line here')).toEqual([])
    expect(bodySpecNames(undefined)).toEqual([])
  })

  it('reads a line that starts with the literal none as naming no spec', () => {
    expect(bodySpecNames('E2E-specs: none')).toEqual([])
    expect(bodySpecNames('E2E-specs: None (infrastructure only; gate unit tests)')).toEqual([])
    expect(bodySpecNames('E2E-specs: none\nE2E-specs: a b')).toEqual(['a', 'b'])
    expect(bodySpecNames('E2E-specs: a none')).toEqual(['a', 'none']) // only a leading none is the empty marker
    expect(select({ body: 'E2E-specs: none (nothing at risk)' }).unknown).toEqual([])
  })

  it('normalises the gh JSON and treats a missing file list as unresolved', () => {
    expect(parsePr({ files: [{ path: 'a.ts' }], body: 'b', baseRefName: 'dev', headRefOid: 'abc' }))
      .toEqual({ files: ['a.ts'], filesComplete: false, body: 'b', baseRefName: 'dev', headRefOid: 'abc' })
    expect(parsePr({})).toEqual({ files: null, filesComplete: false, body: '', baseRefName: 'main', headRefOid: 'HEAD' })
    expect(parsePr(undefined).files).toBeNull()
    expect(parsePr({ files: [], filesComplete: true }).filesComplete).toBe(true)
  })
})

describe('stamps and run arguments', () => {
  it('derives an order-independent 12 hex key', () => {
    expect(stampKey(['b', 'a', 'c'])).toBe(stampKey(['c', 'a', 'b']))
    expect(stampKey(['a', 'b'])).not.toBe(stampKey(['a', 'b', 'c']))
    expect(stampKey(['a'])).toMatch(/^[0-9a-f]{12}$/)
  })

  it('lets a full stamp satisfy any tier and a targeted stamp only its own list', () => {
    const full = stampPath('/repo/.git', 'abc', 'full')
    expect(full).toBe('/repo/.git/kando-e2e-pass/abc.full')
    expect(satisfyingStamps('/repo/.git', 'abc', 'full')).toEqual([full])
    expect(satisfyingStamps('/repo/.git', 'abc', 'deadbeef0000')).toEqual([full, '/repo/.git/kando-e2e-pass/abc.deadbeef0000'])
  })

  it('retries once and halves the workers only under load', () => {
    expect(e2eArgs()).toEqual(['--reporter=line', '--retries=1'])
    expect(e2eArgs({ files: ['tests/e2e/a.spec.ts'], load: 4, cpus: 10 })).toEqual(['--reporter=line', '--retries=1', 'tests/e2e/a.spec.ts'])
    expect(e2eArgs({ load: 12, cpus: 10 })).toEqual(['--reporter=line', '--retries=1', '--workers=2'])
    // the one rule both the decision (e2eArgs) and the run start (resumeArgs, #1283) use
    expect(workerArgs({ load: 10, cpus: 10 })).toEqual([])
    expect(workerArgs({ load: 10.1, cpus: 10 })).toEqual(['--workers=2'])
  })

  it('reads the failing and flaky counts of a line reporter log', () => {
    const log = [
      'Running 5 tests using 2 workers',
      '  1) [chromium] › tests/e2e/a.spec.ts:10:3 › breaks',
      '  1 failed',
      '    [chromium] › tests/e2e/a.spec.ts:10:3 › breaks',
      '  1 flaky',
      '    [chromium] › tests/e2e/b.spec.ts:5:3 › sometimes',
      '  3 passed (10.0s)',
    ].join('\n')
    expect(parseSummary(log)).toEqual({ failed: 1, flaky: ['[chromium] › tests/e2e/b.spec.ts:5:3 › sometimes'] })
    expect(parseSummary('  5 passed (3s)')).toEqual({ failed: 0, flaky: [] })
  })

  it('lets the version files be dirty after the release E2E run but nothing else', () => {
    const files = ['package.json', 'src-tauri/Cargo.toml']
    expect(dirtyOutside(' M package.json\n M src-tauri/Cargo.toml\n', files)).toEqual([])
    expect(dirtyOutside(' M package.json\n?? tests/e2e/test-results/x\n', files)).toEqual(['?? tests/e2e/test-results/x'])
    expect(dirtyOutside('', files)).toEqual([])
  })

  it('words the release refusal with the failing count', () => {
    expect(e2eRefusal({ failed: 3, code: 1 })).toBe('Release refused: the full E2E suite failed (3 failing); nothing was committed, pushed or uploaded')
    expect(e2eRefusal({ failed: 0, code: 137 })).toContain('exit 137')
  })

  it('pauses the release E2E run on a busy machine unless told otherwise', () => {
    expect(loadRefusal(12)).toBeNull()
    expect(loadRefusal(30)).toBeNull()
    expect(loadRefusal(55.4)).toContain('machine load is 55')
    expect(loadRefusal(55, '1')).toBeNull()
  })

  it('words the load refusal with the wait when the release already waited', () => {
    expect(loadRefusal(55.4, undefined, 180)).toContain('machine load is 55 after waiting 180 s for it to fall (limit 30)')
    expect(loadRefusal(20, undefined, 180)).toBeNull()
  })

  describe('load check after verify (#1255)', () => {
    /** A scripted load: each reading takes the next value, the last one repeats; `sleeps` collects the waits. */
    const scripted = (readings: number[]) => {
      let index = 0
      const sleeps: number[] = []
      return {
        sleeps,
        load: () => readings[Math.min(index++, readings.length - 1)]!,
        sleep: async (seconds: number) => { sleeps.push(seconds) },
      }
    }

    it('goes on at once under the limit: one reading, no wait, no line', async () => {
      const lines: string[] = []
      const run = scripted([12])
      expect(await awaitQuietLoad({ ...run, log: line => lines.push(line) })).toBeNull()
      expect(run.sleeps).toEqual([])
      expect(lines).toEqual([])
    })

    it('waits out verify\'s own load and then goes on', async () => {
      const lines: string[] = []
      const run = scripted([56, 47, 38, 29])
      expect(await awaitQuietLoad({ ...run, log: line => lines.push(line) })).toBeNull()
      expect(run.sleeps).toEqual([5, 5, 5])
      expect(lines).toHaveLength(1)
      expect(lines[0]).toContain('load is 56')
    })

    it('still refuses a load that stays high for the whole window, naming the last reading and the wait', async () => {
      const run = scripted([69])
      const refusal = await awaitQuietLoad({ ...run, windowSeconds: 20 })
      expect(refusal).toContain('machine load is 69 after waiting 20 s for it to fall (limit 30)')
      expect(run.sleeps).toEqual([5, 5, 5, 5])
    })

    it('refuses on the last reading when the load falls but is still above the limit at the end', async () => {
      const refusal = await awaitQuietLoad({ ...scripted([90, 60, 41]), windowSeconds: 10 })
      expect(refusal).toContain('machine load is 41')
    })

    it('does not overshoot the window with a poll that does not divide it', async () => {
      const run = scripted([80])
      await awaitQuietLoad({ ...run, windowSeconds: 12, pollSeconds: 5 })
      expect(run.sleeps).toEqual([5, 5, 2])
    })

    it('skips the check entirely with RELEASE_IGNORE_LOAD=1: no reading, no wait', async () => {
      let reads = 0
      const run = scripted([99])
      const result = await awaitQuietLoad({ load: () => { reads++; return 99 }, sleep: run.sleep, ignore: '1' })
      expect(result).toBeNull()
      expect(reads).toBe(0)
      expect(run.sleeps).toEqual([])
    })
  })

  it('asks the OS for a free port', async () => {
    expect(await findFreePort()).toBeGreaterThan(0)
  })
})

describe('progress of a gate run (#830)', () => {
  const begin = (counts: Record<string, number>) => JSON.stringify({ begin: counts })
  const ok = (spec: string, id: string) => JSON.stringify({ ok: spec, id })

  it('counts a spec file as passed only when every test of it ended as expected', () => {
    const text = [begin({ a: 2, b: 1, c: 1 }), ok('a', 'a1'), ok('b', 'b1'), ok('a', 'a1')].join('\n')
    expect(parseProgress(text)).toEqual(['b']) // a: the same test twice is still one of two
    expect(parseProgress(`${text}\n${ok('a', 'a2')}\n`)).toEqual(['a', 'b'])
  })

  it('ignores a line cut off by a killed run, other shapes, and specs without a count', () => {
    const text = [begin({ a: 1 }), ok('a', 'a1'), ok('x', 'x1'), '{"ok":"b","id":', 'not json', '{"begin":{"z":0}}', ok('z', 'z1'), '{"ok":1,"id":2}'].join('\n')
    expect(parseProgress(text)).toEqual(['a'])
    expect(parseProgress('')).toEqual([])
  })

  it('keeps the counts of an earlier run when a resumed run begins with the rest only', () => {
    const text = [begin({ a: 1, b: 2 }), ok('a', 'a1'), ok('b', 'b1'), begin({ b: 2 }), ok('b', 'b2')].join('\n')
    expect(parseProgress(text)).toEqual(['a', 'b'])
  })

  const decision = { specs: ['a', 'b', 'c'], args: ['--reporter=line', '--retries=1', '--workers=2', 'tests/e2e/a.spec.ts', 'tests/e2e/b.spec.ts', 'tests/e2e/c.spec.ts'] }

  it('runs only the spec files that have not passed, with the decision\'s flags and the progress reporter', () => {
    expect(resumeArgs(decision, ['b', 'zz'], '/r/rep.mjs')).toEqual({
      done: ['b'],
      rest: ['a', 'c'],
      args: ['--reporter=line,/r/rep.mjs', '--retries=1', '--workers=2', 'tests/e2e/a.spec.ts', 'tests/e2e/c.spec.ts'],
    })
  })

  it('keeps the decision\'s own args without progress, also the whole suite of a full tier', () => {
    expect(resumeArgs(decision, [], '/r/rep.mjs').args).toEqual(['--reporter=line,/r/rep.mjs', ...decision.args.slice(1)])
    expect(resumeArgs(decision, []).args).toEqual(decision.args)
    const full = { specs: ['a', 'b'], args: ['--reporter=line', '--retries=1'] }
    expect(resumeArgs(full, []).args).toEqual(['--reporter=line', '--retries=1'])
    expect(resumeArgs(full, ['a']).args).toEqual(['--reporter=line', '--retries=1', 'tests/e2e/b.spec.ts'])
  })

  // #1283: the decision is made before the lock wait and the slot drain, while other E2E runs still load the machine; the
  // run starts later. A load read then halved the workers of runs that started on a quiet Mac (25 min instead of 12).
  describe('the worker count at run start (#1283)', () => {
    const quiet = { specs: ['a', 'b', 'c'], args: ['--reporter=line', '--retries=1', 'tests/e2e/a.spec.ts', 'tests/e2e/b.spec.ts', 'tests/e2e/c.spec.ts'] }

    it('drops the halved workers of a decision made under load when the machine is quiet at run start', () => {
      expect(resumeArgs(decision, [], '', { load: 3, cpus: 12 })).toMatchObject({
        args: ['--reporter=line', '--retries=1', 'tests/e2e/a.spec.ts', 'tests/e2e/b.spec.ts', 'tests/e2e/c.spec.ts'],
        workers: 'default (load 3.0 <= 12 cpus)',
      })
      // at the CPU count it is not loaded yet, the same rule as e2eArgs
      expect(resumeArgs(decision, [], '', { load: 12, cpus: 12 }).args).not.toContain('--workers=2')
    })

    it('halves the workers of a quiet decision when the machine is loaded at run start', () => {
      expect(resumeArgs(quiet, [], '/r/rep.mjs', { load: 14.25, cpus: 12 })).toMatchObject({
        args: ['--reporter=line,/r/rep.mjs', '--retries=1', '--workers=2', 'tests/e2e/a.spec.ts', 'tests/e2e/b.spec.ts', 'tests/e2e/c.spec.ts'],
        workers: '2 (load 14.3 > 12 cpus)',
      })
    })

    it('applies the same rule to a resumed run and to the whole suite of a full tier', () => {
      expect(resumeArgs(decision, ['b'], '', { load: 1, cpus: 12 }).args).toEqual(['--reporter=line', '--retries=1', 'tests/e2e/a.spec.ts', 'tests/e2e/c.spec.ts'])
      expect(resumeArgs(quiet, ['a'], '', { load: 40, cpus: 12 }).args).toEqual(['--reporter=line', '--retries=1', '--workers=2', 'tests/e2e/b.spec.ts', 'tests/e2e/c.spec.ts'])
      const full = { specs: ['a', 'b'], args: ['--reporter=line', '--retries=1', '--workers=2'] }
      expect(resumeArgs(full, [], '', { load: 0.5, cpus: 12 }).args).toEqual(['--reporter=line', '--retries=1'])
      expect(resumeArgs({ ...full, args: ['--reporter=line', '--retries=1'] }, [], '', { load: 99, cpus: 12 }).args).toEqual(['--reporter=line', '--retries=1', '--workers=2'])
    })

    it('never changes the spec list or the retries, only the worker flag', () => {
      for (const load of [0, 12, 13, 80]) {
        const { args, done, rest } = resumeArgs(decision, ['c'], '', { load, cpus: 12 })
        expect(args.filter(arg => arg.endsWith('.spec.ts'))).toEqual(['tests/e2e/a.spec.ts', 'tests/e2e/b.spec.ts'])
        expect(args).toContain('--retries=1')
        expect({ done, rest }).toEqual({ done: ['c'], rest: ['a', 'b'] })
      }
    })

    it('CLI: decides with the load at run start (E2E_GATE_RUN_LOAD is the test seam for it)', () => {
      const dir = mkdtempSync(join(tmpdir(), 'kando-gate-progress-'))
      const cli = (input: object, load: string) => JSON.parse(execFileSync('node', [resolve(root, 'scripts/e2e-gate.mjs'), 'run-args', join(dir, 'none.progress')], {
        input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, E2E_GATE_RUN_LOAD: load },
      }))
      expect(cli(decision, '0').args).not.toContain('--workers=2')
      // the seam names itself, so a value left exported in a shell cannot pass for the real load
      expect(cli(decision, '0').workers).toMatch(/^default \(load 0\.0 <= \d+ cpus\), E2E_GATE_RUN_LOAD$/)
      expect(cli(quiet, '9999').args).toContain('--workers=2')
      expect(cli(quiet, '9999').workers).toMatch(/^2 \(load 9999\.0 > \d+ cpus\), E2E_GATE_RUN_LOAD$/)
      rmSync(dir, { recursive: true })
    })

    // The 1-minute average lags: right after the runs the gate waited for have ended it still reads their load (review of #1286).
    describe('settleLoad', () => {
      const run = (loads: number[], maxSeconds: number) => {
        const slept: number[] = []
        let i = 0
        const read = () => loads[Math.min(i++, loads.length - 1)]!
        return settleLoad({ read, cpus: 12, maxSeconds, sleep: async (s) => { slept.push(s) } }).then(result => ({ ...result, slept }))
      }

      it('reads once on a quiet machine, and once without a settle time', async () => {
        expect(await run([3], 90)).toEqual({ load: 3, waited: 0, slept: [] })
        expect(await run([40, 2], 0)).toEqual({ load: 40, waited: 0, slept: [] })
      })

      it('waits while the load falls, and stops once it is at or below the CPU count', async () => {
        expect(await run([20, 17, 14, 12, 9], 90)).toEqual({ load: 12, waited: 15, slept: [5, 5, 5] })
      })

      it('stops after two readings that do not fall (a busy machine pays two polls, not the whole settle time)', async () => {
        expect(await run([30, 30, 30], 90)).toEqual({ load: 30, waited: 10, slept: [5, 5] })
        expect(await run([30, 31, 32], 90)).toEqual({ load: 32, waited: 10, slept: [5, 5] })
      })

      it('goes on after one equal reading, the average\'s own update step, when the next one falls', async () => {
        expect(await run([14, 14, 11], 90)).toEqual({ load: 11, waited: 10, slept: [5, 5] })
        expect(await run([20, 20, 18, 18, 18], 90)).toEqual({ load: 18, waited: 20, slept: [5, 5, 5, 5] })
      })

      it('never waits longer than its settle time', async () => {
        const falling = Array.from({ length: 40 }, (_, k) => 100 - k)
        expect(await run(falling, 90)).toMatchObject({ waited: 90, load: 82 })
        expect(await run(falling, 7)).toMatchObject({ waited: 5, load: 99 })
      })
    })
  })

  it('leaves nothing to run when every spec file passed (the hook must not start the whole suite then)', () => {
    expect(resumeArgs(decision, ['a', 'b', 'c'])).toMatchObject({ done: ['a', 'b', 'c'], rest: [] })
  })

  it('CLI: reads the decision from stdin and a missing progress file as none', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kando-gate-progress-'))
    const cli = (file: string) => JSON.parse(execFileSync('node', [resolve(root, 'scripts/e2e-gate.mjs'), 'run-args', file, '/r/rep.mjs'], { input: JSON.stringify(decision), encoding: 'utf8' }))
    expect(cli(join(dir, 'none.progress'))).toMatchObject({ done: [], rest: ['a', 'b', 'c'] })
    writeFileSync(join(dir, 'x.progress'), [begin({ a: 1, b: 1 }), ok('a', 'a1')].join('\n'))
    expect(cli(join(dir, 'x.progress'))).toMatchObject({ done: ['a'], rest: ['b', 'c'] })
    rmSync(dir, { recursive: true })
  })

  describe('the reporter', () => {
    const test = (file: string, expectedStatus = 'passed') => ({ id: `${file}-1`, location: { file }, expectedStatus })
    const record = (events: (r: InstanceType<typeof GateProgressReporter>) => void) => {
      const dir = mkdtempSync(join(tmpdir(), 'kando-gate-reporter-'))
      const out = join(dir, 'p.progress')
      process.env.E2E_GATE_PROGRESS = out
      try {
        events(new GateProgressReporter())
      } finally {
        delete process.env.E2E_GATE_PROGRESS
      }
      const text = (() => {
        try {
          return readFileSync(out, 'utf8')
        } catch {
          return ''
        }
      })()
      rmSync(dir, { recursive: true })
      return text
    }

    it('writes the counts per spec file and each attempt that ended as expected', () => {
      const text = record((r) => {
        r.onBegin({}, { allTests: () => [test('/w/tests/e2e/a.spec.ts'), test('/w/tests/e2e/a.spec.ts'), test('/w/tests/e2e/b.spec.ts')] })
        r.onTestEnd(test('/w/tests/e2e/a.spec.ts'), { status: 'failed' }) // a retry follows
        r.onTestEnd(test('/w/tests/e2e/a.spec.ts'), { status: 'passed' })
        r.onTestEnd(test('/w/tests/e2e/b.spec.ts'), { status: 'interrupted' }) // killed by the watchdog
        r.onTestEnd(test('/w/tests/e2e/b.spec.ts'), { status: 'skipped' }) // did not run after a serial failure
        r.onTestEnd(test('/w/tests/e2e/b.spec.ts', 'skipped'), { status: 'skipped' }) // test.skip()
        r.onTestEnd(test('/w/tests/e2e/b.spec.ts', 'failed'), { status: 'failed' }) // test.fail()
      })
      expect(text.trim().split('\n').map(line => JSON.parse(line))).toEqual([
        { begin: { a: 2, b: 1 } },
        { ok: 'a', id: '/w/tests/e2e/a.spec.ts-1' },
        { ok: 'b', id: '/w/tests/e2e/b.spec.ts-1' },
        { ok: 'b', id: '/w/tests/e2e/b.spec.ts-1' },
      ])
    })

    it('records nothing without E2E_GATE_PROGRESS and prints nothing', () => {
      const r = new GateProgressReporter()
      expect(r.printsToStdio()).toBe(false)
      expect(() => r.onBegin({}, { allTests: () => [test('/w/a.spec.ts')] })).not.toThrow()
    })
  })
})

describe('gate CLI', () => {
  const run = (input: unknown, env: Record<string, string> = {}) => JSON.parse(
    execFileSync('node', [resolve(root, 'scripts/e2e-gate.mjs')], { input: JSON.stringify(input), encoding: 'utf8', env: { ...process.env, E2E_GATE: '', ...env } }),
  ) as { tier: string, args: string[], specs: string[], byText: string[], reason: string, mode?: string, coverage?: unknown, unrecorded?: string[] }

  it('takes the gh JSON on stdin and prints the decision with the Playwright arguments', () => {
    const targeted = run({ files: [{ path: 'composables/useDataFolder.ts' }], body: '' })
    expect(targeted.tier).toBe('targeted')
    expect(targeted.args.slice(0, 2)).toEqual(['--reporter=line', '--retries=1'])
    expect(targeted.args).toContain('tests/e2e/data-settings.spec.ts')
  })

  it('runs the mapped spec files for a risk area, not the whole suite, and nothing for docs', () => {
    const risk = run({ files: [{ path: 'store/tasks.ts' }], body: '' })
    expect(risk.tier).toBe('targeted')
    const specFiles = risk.args.filter(arg => arg.endsWith('.spec.ts'))
    expect(specFiles).toContain('tests/e2e/drag-sync.spec.ts')
    expect(specFiles.length).toBeGreaterThan(0)
    expect(specFiles.length).toBeLessThan(existingSpecs.length)
    expect(run({ files: [{ path: 'docs/a.md' }], body: '' })).toMatchObject({ tier: 'skip', args: [] })
  })

  it('reads the coverage record the environment names, and says when there is none (#1241)', () => {
    const off = run({ files: [{ path: 'store/tasks.ts' }], body: '' })
    expect(off.reason).toMatch(/; no coverage record \(E2E_COVERAGE_RECORD=off\)$/)
    expect(off.coverage).toBeNull()
    const dir = mkdtempSync(join(tmpdir(), 'kd-gate-record-'))
    try {
      const head = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
      const offSpecs = off.specs
      const extra = existingSpecs.find(name => !offSpecs.includes(name))!
      const record = { version: 1, commit: head, runId: '77', createdAt: '', specs: [extra], partial: [], bundled: ['store/tasks.ts'], files: { 'store/tasks.ts': { [extra]: '1-5' } } }
      writeFileSync(join(dir, 'record.json'), JSON.stringify(record))
      // the head is its own base (also in CI's depth-1 checkout, which has no `origin/main`): the file has no hunk, so it
      // counts at file level and the record's spec joins
      const used = run({ files: [{ path: 'store/tasks.ts' }, { path: 'server/api/notion/tasks.get.ts' }], body: '', baseRefName: head, headRefOid: head }, { E2E_COVERAGE_RECORD: join(dir, 'record.json') })
      expect(used.coverage).toEqual({ runId: '77', commit: head, specs: 1 })
      expect(used.specs).toContain(extra)
      expect(used.unrecorded).toEqual(['server/api/notion/tasks.get.ts'])
      expect(used.reason).toMatch(/ \+ coverage$/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('runs the importers of a changed helper, read from the checkout', () => {
    const result = run({ files: [{ path: 'tests/e2e/helpers/notionWizard.ts' }], body: '' })
    expect(result.args).toEqual(expect.arrayContaining(['tests/e2e/sources-settings.spec.ts', 'tests/e2e/welcome-setup.spec.ts']))
  })

  it('runs the whole suite (no spec files) only for E2E_GATE=full', () => {
    const full = JSON.parse(
      execFileSync('node', [resolve(root, 'scripts/e2e-gate.mjs')], { input: JSON.stringify({ files: [{ path: 'utils/middleEllipsis.ts' }] }), encoding: 'utf8', env: { ...process.env, E2E_GATE: 'full' } }),
    ) as { tier: string, args: string[], specs: string[] }
    expect(full.tier).toBe('full')
    expect(full.args.filter(arg => arg.endsWith('.spec.ts'))).toEqual([])
    expect(full.specs).toEqual(existingSpecs)
  })

  it('runs only the design scan and the screenshots for a stylesheet-only PR, whatever the risk area says', () => {
    const specs = [...config.design!.specs, ...VISUAL].toSorted()
    const result = run({ files: [{ path: 'assets/css/dnd.css' }], body: '' })
    expect(result).toMatchObject({ tier: 'targeted', specs })
    expect(result.args.filter(arg => arg.endsWith('.spec.ts'))).toEqual(specs.map(name => `tests/e2e/${name}.spec.ts`))
  })

  it('runs only the touched specs for css plus a spec', () => {
    const result = run({ files: [{ path: 'assets/css/dnd.css' }, { path: 'tests/e2e/a11y.spec.ts' }], body: '' })
    expect(result.tier).toBe('targeted')
    expect(result.args.filter(arg => arg.endsWith('.spec.ts'))).toEqual(['a11y', ...config.design!.specs, ...VISUAL].toSorted().map(name => `tests/e2e/${name}.spec.ts`))
  })

  it('falls back to the full suite when gh gave nothing usable', () => {
    expect(run({}).tier).toBe('full')
  })

  // #962: no testing mode: the decision has no `mode` field and the old environment override is ignored
  it('reports no testing mode and ignores KANDO_TESTING_MODE', () => {
    const input = { files: [{ path: 'composables/useBoardDndKit.ts' }], body: '' }
    const plain = run(input)
    expect(plain.tier).toBe('targeted')
    expect(plain).not.toHaveProperty('mode')
    expect(run(input, { KANDO_TESTING_MODE: 'fast' })).toEqual(plain)
  })

  // Wiring of the git reads (#525), replayed on the commit that caused the escape (#508). The spec text is today's,
  // so this proves the CLI reads the locale diff, not the historical miss (the unit test above does).
  const hasEvidenceCommit = (() => {
    try {
      execFileSync('git', ['cat-file', '-e', '3d7085b7479af1e6e1ee5fca68711356272631ee^{commit}'], { cwd: root, stdio: 'ignore' })
      return true
    } catch {
      return false
    }
  })()
  it.skipIf(!hasEvidenceCommit)('selects the specs that name a changed label, read from the git diff of the PR head', () => {
    const result = run({ files: [{ path: 'i18n/locales/de.json' }], body: '', baseRefName: '3d7085b7479af1e6e1ee5fca68711356272631ee~1', headRefOid: '3d7085b7479af1e6e1ee5fca68711356272631ee' })
    expect(result.byText).toContain('source-icon-footer')
    expect(result.reason).toContain('label/testid match')
  }, 30_000)
})

describe('config guard', () => {
  const tracked = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\n').filter(Boolean)

  it('names only specs that exist in tests/e2e', () => {
    const named = [...config.smoke, ...config.map.flatMap(rule => rule.specs)]
    expect(named.filter(name => !existingSpecs.includes(name)), 'a renamed or deleted spec is still named in .claude/hooks/e2e-gate.json: rename or remove it in "smoke" and in every "specs" list').toEqual([])
  })

  it('has no duplicate smoke entry and the agreed seven', () => {
    expect(config.smoke).toEqual(['smoke', 'drag-and-drop', 'task-detail', 'notion-stub-sync', 'data-safety', 'completion-undo', 'source-failure'])
  })

  // Matches every map glob against every tracked file: past the 5 s default under parallel-worker load (#520).
  it('has no full list and a tracked file behind every map glob', () => {
    expect(config).not.toHaveProperty('full')
    const globs = config.map.flatMap(rule => rule.paths)
    expect(globs.filter(glob => !tracked.some(file => matchesGlob(file, glob)))).toEqual([])
  }, 30_000)

  it('maps every file of the former full areas to at least one rule (an unmapped file would run smoke only)', () => {
    const isTest = (file: string) => file.endsWith('.md') || /(^|\/)(__tests__|tests)\//.test(file) || /\.(test|spec)\.ts$/.test(file) || file.endsWith('tests_cloud.rs') || file.endsWith('tests_safety.rs')
    const areas = tracked.filter(file => !isTest(file) && /^(store\/|integrations\/|server\/(api|middleware|utils)\/|utils\/dataFile\/|src-tauri\/src\/|types\/(store\/|(dataFile|task|taskSource|taskPosition|state|pendingTimeUpdate)\.ts)|lib\/(dataStorage|dataBackendTauri|dataStatus|secrets|taskSources|taskDates|integrationHealth)|plugins\/(00\.data-storage|pinia|e2e-seed|secrets))/.test(file))
    expect(areas.length).toBeGreaterThan(40)
    expect(areas.filter(file => !config.map.some(rule => rule.paths.some(glob => matchesGlob(file, glob))))).toEqual([])
  })
})

describe('mapping coverage guard (review of #447, M2)', () => {
  const tracked = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\n').filter(Boolean)
  const smoke = new Set(config.smoke)
  /** Files that deliberately map to no spec beyond smoke, each with its reason. */
  const NO_SPEC: Record<string, string> = {
    'types/globals.d.ts': 'ambient declarations, typecheck is the check',
    'types/pinia-persist.d.ts': 'ambient declarations, typecheck is the check',
  }
  const sourceFiles = tracked.filter(file => /^(components|composables|lib|pages|utils|plugins|layouts|types)\//.test(file) && !/\.sw[a-p]$/.test(file))
  const specsBeyondSmoke = (file: string) => config.map.filter(rule => rule.paths.some(glob => matchesGlob(file, glob))).flatMap(rule => rule.specs).filter(name => !smoke.has(name))

  it('finds the source files to guard', () => {
    expect(sourceFiles.length).toBeGreaterThan(250)
  })

  it('maps every source file of components/, composables/, lib/, pages/, utils/, plugins/, layouts/ and types/ to a spec beyond smoke', () => {
    const unmapped = sourceFiles.filter(file => !(file in NO_SPEC) && specsBeyondSmoke(file).length === 0)
    expect(unmapped, 'new source files need a map rule in .claude/hooks/e2e-gate.json (the area and the specs that exercise them)').toEqual([])
  })

  it('keeps the allow-list short and live: every entry exists and really maps to nothing', () => {
    expect(Object.keys(NO_SPEC).length).toBeLessThanOrEqual(5)
    for (const file of Object.keys(NO_SPEC)) {
      expect(sourceFiles, file).toContain(file)
      expect(specsBeyondSmoke(file), file).toEqual([])
    }
  })

  it('has at least one importing spec for every helper below tests/e2e/helpers', () => {
    const helpers = Object.keys(e2eSources).filter(path => path.startsWith('tests/e2e/helpers/'))
    expect(helpers.length).toBeGreaterThan(0)
    for (const helper of helpers) expect(specsImportingHelpers([helper], e2eSources), helper).not.toEqual([])
  })
})

// #493: the app shell (app bar, Mehr panel, layouts, app.vue) sets the geometry every phone-width and drag spec depends on.
// Two specs only failed in an E2E_GATE=full run of #489 because the shell files mapped to a narrow set, and #475 changed
// useArchiveDoneTasks.ts without running the spec that clicked its old undo.
describe('app shell and archive mappings (#493)', () => {
  const smoke = new Set(config.smoke)
  const specsFor = (file: string) => new Set(select({ files: [file, 'tests/store/tasks.test.ts'] }).specs)
  const SHELL_FILES = ['app.vue', 'layouts/sub-page.vue', 'components/nav/AppNav.vue', 'components/nav/MorePanel.vue', 'composables/useNavIndicator.ts', 'lib/navSpring.ts', 'assets/css/app-nav.css']
  /** Specs that mention a 390px viewport but never assert shell geometry: `desktop-pages-shots` self-skips without DESKTOP_SHOTS_DIR; `ui-shell` (#65) and `ui-catalog` (#66) drive the dev-only `/ui` page, which has no app bar. */
  // reminders-setup: its 390px case asserts the setup's own progress bar and 44px targets, not the app shell (the welcome page has no bar)
  // feedback: its 390px case (#1177) asserts the element picker's hint bar, a fixed overlay of its own, not the app shell
  // eink: its 390px case (#1268) asserts the drawer's outline under html[data-eink], not the app shell
  // native-menu: its 390 test reads the iOS app's computed overscroll of the column pages (#1270), no shell geometry
  // app-store: 390 only names the size of its opt-in screenshots (APP_STORE_SHOTS_DIR)
  const NO_PHONE_ASSERTIONS = new Set(['app-store', 'desktop-pages-shots', 'ui-shell', 'ui-catalog', 'reminders-setup', 'feedback', 'eink', 'native-menu'])
  const phoneSpecs = existingSpecs.filter(name => /\b390\b/.test(e2eSources[`tests/e2e/${name}.spec.ts`] ?? '') && !NO_PHONE_ASSERTIONS.has(name))
  const dndSpecs = config.map.find(rule => rule.paths.includes('composables/useBoardDndKit.ts'))?.specs ?? []
  /** The failure names the fix (kd#215): `.claude/rules/e2e.md` loads only once a file under tests/e2e is read, which is after a new spec was written. */
  const SHELL_FIX = 'a spec that names a 390 viewport (or belongs to the DnD spec set) must run when the app shell changes: add its name to the "specs" of the app-shell rule in .claude/hooks/e2e-gate.json (the rule whose "paths" hold app.vue and components/nav/**), or move the test into a spec that rule already lists; a spec that mentions 390 without asserting shell geometry goes into NO_PHONE_ASSERTIONS in this file with its reason'

  it('finds the specs to guard', () => {
    expect(phoneSpecs).toEqual(expect.arrayContaining(['archive-feature', 'mobile-app-bar', 'stack-mobile']))
    expect(dndSpecs).toEqual(expect.arrayContaining(['dnd-open-column-gap', 'stack-dnd']))
  })

  it.each(SHELL_FILES)('runs every spec with a 390px viewport and the whole DnD spec set when %s changes', (file) => {
    const specs = specsFor(file)
    expect([...phoneSpecs, ...dndSpecs].filter(name => !specs.has(name)), SHELL_FIX).toEqual([])
    for (const name of ['archive-feature', 'dnd-open-column-gap']) expect(specs.has(name), name).toBe(true)
  })

  it('names the reason in the area of the shell rule', () => {
    const rule = config.map.find(entry => entry.paths.includes('app.vue') && entry.paths.includes('components/nav/**')) as { area?: string } | undefined
    expect(rule?.area).toMatch(/390px/)
    expect(rule?.area).toMatch(/drag/i)
  })

  it('maps useArchiveDoneTasks.ts to archive-feature and mixed-board-features', () => {
    const specs = specsFor('composables/useArchiveDoneTasks.ts')
    for (const name of ['archive-feature', 'mixed-board-features', 'day-close', 'new-day-recap']) expect(specs.has(name), name).toBe(true)
    // the shell set is not dragged in by it
    expect(specs.has('app-nav')).toBe(false)
    expect(smoke.has('mixed-board-features')).toBe(false)
  })
})

describe('persisted-data coverage guard', () => {
  // Every file that hydrates or persists state must run E2E: at least a mapped spec set.
  const persistedApi = /appStorage|PERSISTED_KEYS|afterHydrate|\bpersist\b|localStorage/
  const sources = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'lib', 'plugins', 'utils', 'types'], { cwd: root, encoding: 'utf8' })
    .split('\n').filter(file => /\.(ts|mjs|vue)$/.test(file) && !/\.d\.m?ts$/.test(file))
  const users = sources.filter(file => persistedApi.test(readFileSync(resolve(root, file), 'utf8')))

  it('finds the persistence users to guard', () => {
    expect(users).toEqual(expect.arrayContaining(['lib/dataStorage.ts', 'plugins/pinia.ts', 'plugins/e2e-seed.client.ts']))
  })

  it('maps every lib/, plugins/, utils/ and types/ file using the persistence APIs to a spec set', () => {
    const unguarded = users.filter((file) => {
      return select({ files: [file] }).unmapped.length > 0
    })
    expect(unguarded).toEqual([])
  })

  it.each([
    'types/task.ts', 'types/state.ts', 'types/taskSource.ts', 'types/pendingTimeUpdate.ts', 'lib/dataBackendTauri.ts', 'lib/dataStatus.ts',
    'plugins/00.data-storage.client.ts', 'plugins/e2e-seed.client.ts', 'utils/mapHelpers.ts', 'lib/secrets.ts', 'lib/taskSources.ts', 'lib/taskDates.ts',
  ])('maps %s to related specs beyond smoke', (file) => {
    const result = select({ files: [file] })
    expect(result.tier).toBe('targeted')
    expect(result.specs.length).toBeGreaterThan(config.smoke.length)
  })

  it('runs board specs for pages/tasks.vue', () => {
    const result = select({ files: ['pages/tasks.vue'] })
    expect(result.unmapped).toEqual([])
    expect(result.specs).toContain('sorting')
  })
})

describe('label and testid selection (#525)', () => {
  // The spec text of source-icon-footer as it stood when #508 broke it (before #521): it names the group by its
  // label, two option labels and a button count, but not the new "Aktivität" option.
  const SOURCES: Record<string, string> = {
    'tests/e2e/source-icon-footer.spec.ts': [
      "import { openMore } from './helpers/appNav'",
      "const options = (await openMore(page)).getByRole('group', { name: 'Gruppieren nach' }).getByRole('button')",
      "await expect(options.nth(0)).toHaveText('Thema')",
      "await expect(options.nth(1)).toHaveText('Priorität')",
      "await expect(panel.getByRole('group', { name: 'Gruppieren nach' }).getByRole('button')).toHaveCount(3)",
    ].join('\n'),
    'tests/e2e/other.spec.ts': "await page.getByTestId('source-row-notion').click()\nawait expect(page.getByText('Etwas anderes')).toBeVisible()",
    'tests/e2e/helperuser.spec.ts': "import { chip } from './helpers/chips'\nawait chip(page)",
    'tests/e2e/helpers/chips.ts': "export const chip = (page) => page.getByTestId('timebox-chip-value')",
    'tests/e2e/unrelated.spec.ts': "await page.getByText('Ganz anderer Text').click()",
  }

  describe('localeStrings', () => {
    it('adds the sibling values of an added key (the #508 diff)', () => {
      const before = { nav: { grouping: { priority: 'Priorität', topic: 'Thema' }, groupBy: 'Gruppieren nach' } }
      const after = { nav: { grouping: { activity: 'Aktivität', priority: 'Priorität', topic: 'Thema' }, groupBy: 'Gruppieren nach' } }
      expect(localeStrings(before, after)).toEqual(['Priorität', 'Thema'])
    })

    it('contributes the old value of a changed key, not its siblings', () => {
      expect(localeStrings({ a: { x: 'Alt', y: 'Nachbar' } }, { a: { x: 'Neu', y: 'Nachbar' } })).toEqual(['Alt'])
    })

    it('contributes the old value and the siblings of a removed key, and every value of a removed object', () => {
      expect(localeStrings({ a: { x: 'Weg', y: 'Nachbar' } }, { a: { y: 'Nachbar' } })).toEqual(['Nachbar', 'Weg'])
      expect(localeStrings({ a: { b: { x: 'Eins', y: 'Zwei' } } }, { a: {} })).toEqual(['Eins', 'Zwei'])
    })

    it('treats an absent file as empty and ignores identical files', () => {
      expect(localeStrings({}, { a: { x: 'Neu' } })).toEqual([])
      expect(localeStrings({ a: { x: 'Gleich' } }, { a: { x: 'Gleich' } })).toEqual([])
    })

    it('splits placeholders and plural bars and drops fragments shorter than 3 characters', () => {
      expect(localeStrings({ a: { x: '{source}-Verbindung reparieren', y: 'Ja | Nein, danke', z: '{n}' } }, {})).toEqual(['-Verbindung reparieren', 'Nein, danke']) // still a substring of "Notion-Verbindung reparieren"
    })
  })

  describe('testIdStrings', () => {
    it('reads added and removed static ids, template literals by their prefix, and object keys', () => {
      const diff = [
        'diff --git a/components/X.vue b/components/X.vue', '--- a/components/X.vue', '+++ b/components/X.vue', '@@ -1,2 +1,2 @@',
        '-  <p data-testid="data-folder-target">x</p>',
        '+  <p data-testid="data-folder-chosen">x</p>',
        '+  <li :data-testid="`source-row-${row.id}`">',
        "+  const attrs = { 'data-testid': 'chip-value' }",
        '+  <i data-testid="abc">',
        '   <b data-testid="context-line">',
      ].join('\n')
      expect(testIdStrings(diff)).toEqual(['chip-value', 'data-folder-chosen', 'data-folder-target', 'source-row-'])
    })

    it('ignores diff headers, an id that is fully dynamic and a bound variable', () => {
      expect(testIdStrings('+++ b/data-testid="header-only"\n+  <i :data-testid="`${id}`">')).toEqual([])
      expect(testIdStrings('+  <i :data-testid="testId">\n+  <i :data-testid="props.testId">')).toEqual([])
      expect(testIdStrings('+  <i :data-testid="\'chip-\' + id">')).toEqual(['chip-'])
      expect(testIdStrings('+  <i :data-testid="state === \'rejected\' ? \'github-token-rejected\' : \'github-token-empty\'">')).toEqual(['github-token-empty', 'github-token-rejected', 'rejected']) // a compared literal is taken too: over-selecting is the safe side
      expect(testIdStrings('+  <i :data-testid="testId ?? \'default-id\'">')).toEqual(['default-id'])
      expect(testIdStrings('+  <i :data-testid="open ? `chip-${id}` : \'chip-done\'">')).toEqual(['chip-', 'chip-done'])
    })
  })

  describe('specsMentioning', () => {
    it('finds the specs that contain a string, directly or through an imported helper', () => {
      expect(specsMentioning(['Thema'], SOURCES)).toEqual(['source-icon-footer'])
      expect(specsMentioning(['source-row-'], SOURCES)).toEqual(['other'])
      expect(specsMentioning(['timebox-chip-value'], SOURCES)).toEqual(['helperuser'])
    })

    it('finds nothing for an unknown string or an empty list', () => {
      expect(specsMentioning(['Aktivität'], SOURCES)).toEqual([])
      expect(specsMentioning([], SOURCES)).toEqual([])
    })
  })

  describe('selectE2e', () => {
    // No rule names utils/groupingOptions.ts: the mapping #521 added by hand is exactly what must not be needed.
    const bareConfig = { smoke: ['smoke'], map: [] }
    const specsByText = ['smoke', 'source-icon-footer', 'other', 'helperuser', 'unrelated']
    const decide = (files: string[], strings: string[], failed: string[] = [], extra: object = {}) => selectE2e({
      files, config: bareConfig, existingSpecs: specsByText,
      changedStrings: () => ({ strings, failed }),
      specsMentioning: found => specsMentioning(found, SOURCES),
      ...extra,
    })

    it('selects source-icon-footer for the #508 diff without any path rule for the changed file', () => {
      const strings = localeStrings(
        { nav: { grouping: { priority: 'Priorität', topic: 'Thema' } } },
        { nav: { grouping: { activity: 'Aktivität', priority: 'Priorität', topic: 'Thema' } } },
      )
      const result = decide(['utils/groupingOptions.ts', 'i18n/locales/de.json', 'tests/utils/groupingOptions.test.ts'], strings)
      expect(result.specs).toContain('source-icon-footer')
      expect(result.byText).toEqual(['source-icon-footer'])
      expect(result.reason).toBe('smoke + mapped + touched specs + label/testid match')
    })

    it('selects nothing extra when no spec names the changed strings', () => {
      const result = decide(['i18n/locales/de.json'], ['Kein Treffer'])
      expect(result).toMatchObject({ specs: ['smoke'], byText: [], reason: 'smoke + mapped + touched specs' })
    })

    it('does not pick a spec that only contains an unrelated value', () => {
      expect(decide(['i18n/locales/de.json'], ['Thema']).specs).not.toContain('unrelated')
    })

    it('names a file whose diff git could not read and adds nothing for it', () => {
      const result = decide(['i18n/locales/de.json'], [], ['i18n/locales/de.json'])
      expect(result.specs).toEqual(['smoke'])
      expect(result.reason).toContain('text judge failed: i18n/locales/de.json')
    })

    it('keeps a style-only PR at tier style and E2E_GATE=full at the whole suite, whatever the strings are', () => {
      expect(decide(['assets/css/board.css'], ['Thema']).tier).toBe('style')
      expect(decide(['components/A.vue'], ['Thema'], [], { isStyleOnlyVueFile: () => ({ styleOnly: true, failed: false }) })).toMatchObject({ tier: 'style', specs: [] })
      expect(decide(['i18n/locales/de.json'], ['Thema'], [], { env: { E2E_GATE: 'full' } })).toMatchObject({ tier: 'full', specs: specsByText.toSorted() })
    })

    it('leaves the selection of the checked-in rules untouched when no string changed', () => {
      const files = ['components/settings/DataBackupList.vue']
      const withText = selectE2e({ files, config, existingSpecs, changedStrings: () => ({ strings: [], failed: [] }), specsMentioning: found => specsMentioning(found, e2eSources) })
      expect(withText.specs).toEqual(select({ files }).specs)
    })
  })

  describe('changedTextStrings (diff against the merge base)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'kando-gate-text-'))
    const git = (...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' }).trim()
    const write = (file: string, text: string) => {
      mkdirSync(join(dir, file, '..'), { recursive: true })
      writeFileSync(join(dir, file), text)
    }
    const commit = (message: string) => {
      git('add', '-A')
      git('commit', '-q', '-m', message)
      return git('rev-parse', 'HEAD')
    }

    it('reads changed locale values and testids from the PR head, not from the moved base', () => {
      git('init', '-q', '-b', 'main')
      write('i18n/locales/de.json', JSON.stringify({ g: { topic: 'Thema', priority: 'Priorität' } }))
      write('components/A.vue', '<template><p data-testid="chip-value">x</p></template>\n')
      write('tests/x.test.ts', 'data-testid="never-read"\n')
      commit('base')
      git('checkout', '-q', '-b', 'pr')
      write('i18n/locales/de.json', JSON.stringify({ g: { activity: 'Aktivität', topic: 'Thema', priority: 'Priorität' } }))
      write('components/A.vue', '<template><p data-testid="chip-total">x</p></template>\n')
      write('tests/x.test.ts', 'data-testid="never-read-either"\n')
      write('i18n/locales/en.json', JSON.stringify({ g: { activity: 'Activity' } }))
      const head = commit('pr')
      git('checkout', '-q', 'main')
      write('i18n/locales/de.json', JSON.stringify({ g: { topic: 'Anderes' } }))
      commit('main moves on')

      const files = ['i18n/locales/de.json', 'i18n/locales/en.json', 'components/A.vue', 'tests/x.test.ts', 'docs/a.md']
      expect(changedTextStrings('main', head, dir)(files)).toEqual({ strings: ['Priorität', 'Thema', 'chip-total', 'chip-value'], failed: [] })
      rmSync(dir, { recursive: true, force: true })
    }, 30_000)

    it('names a file it cannot judge', () => {
      expect(changedTextStrings('no-such-branch', 'HEAD', root)(['i18n/locales/de.json'])).toEqual({ strings: [], failed: ['i18n/locales/de.json'] })
      // a sha, not the name `HEAD`: `origin/HEAD` exists in a clone and would make this a diff against origin/main
      const sha = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
      expect(changedTextStrings(sha, sha, root)(['i18n/locales/de.json'])).toEqual({ strings: [], failed: [] })
    })
  })
})

describe('selectE2e with the coverage record (#1241)', () => {
  /** A fake record lookup: each file names the specs that ran its changed lines; `unrecorded` files it does not know. */
  const coverage = (byFile: Record<string, string[]>, extra: { note?: string, failed?: string[] } = {}) => {
    const calls: string[][] = []
    return {
      calls,
      input: {
        runId: '900',
        commit: 'c0ffee',
        specsFor: (files: string[]) => {
          calls.push(files)
          return { specs: [...new Set(files.flatMap(file => byFile[file] ?? []))].sort(), unrecorded: files.filter(file => !(file in byFile)), fileLevel: [], ...extra }
        },
      },
    }
  }
  const run = (files: string[], cov?: Parameters<typeof selectE2e>[0]['coverage'], more: Partial<Parameters<typeof selectE2e>[0]> = {}) => selectE2e({
    files, config, existingSpecs, coverage: cov,
    isStyleOnlyVueFile: () => ({ styleOnly: false, failed: false }),
    specsImportingHelper: helpers => specsImportingHelpers(helpers, e2eSources), ...more,
  })
  const extra = existingSpecs.find(name => !run(['components/task/TaskCard.vue']).specs.includes(name))!

  it('adds the specs that ran a changed line to the targeted selection and never drops one', () => {
    const files = ['components/task/TaskCard.vue', 'store/tasks.ts', 'server/api/notion/tasks.get.ts']
    const without = run(files)
    const { input, calls } = coverage({ 'components/task/TaskCard.vue': [extra, 'smoke'], 'store/tasks.ts': [] })
    const withRecord = run(files, input)
    expect(withRecord.specs).toEqual([...new Set([...without.specs, extra])].sort())
    expect(withRecord).toMatchObject({ tier: 'targeted', unrecorded: ['server/api/notion/tasks.get.ts'], coverage: { runId: '900', commit: 'c0ffee', specs: 1 } })
    expect(withRecord.reason).toBe(`${without.reason} + coverage`)
    expect(withRecord.key).not.toBe(without.key)
    // only code files reach the record: docs, specs, helpers and other test files do not
    expect(calls).toEqual([files])
  })

  it('keeps every spec of today for any input: the record only adds (superset over a sample of real files)', () => {
    const sample = ['store/tasks.ts', 'app.config.ts', 'components/board/BoardColumn.vue', 'composables/useTaskSync.ts', 'lib/icons.ts', 'i18n/locales/de.json', 'pages/tasks.vue']
    const empty = coverage({}).input
    for (const file of sample) {
      const without = run([file]).specs
      expect(run([file], empty).specs, file).toEqual(without)
      expect(run([file], coverage({ [file]: [extra] }).input).specs, file).toEqual(expect.arrayContaining(without))
    }
  })

  it('names a missing record and the lookup notes in the reason, and selects as today', () => {
    const without = run(['store/tasks.ts'])
    const missing = run(['store/tasks.ts'], { missing: 'gh failed: offline' })
    expect(missing).toMatchObject({ specs: without.specs, coverage: null, unrecorded: [], reason: `${without.reason}; no coverage record (gh failed: offline)` })
    const noted = run(['store/tasks.ts'], coverage({ 'store/tasks.ts': [] }, { note: 'coverage: record commit unknown, file level', failed: ['x.ts'] }).input)
    expect(noted.reason).toBe(`${without.reason}; coverage: record commit unknown, file level; coverage judge failed: x.ts`)
    // not configured (the pure call of older callers): no note, no fields
    expect(without).toMatchObject({ coverage: null, unrecorded: [] })
    expect(without.reason).not.toMatch(/coverage/)
  })

  it('leaves the skip, style, doc-block and full tiers alone and never reads the record there', () => {
    const { input, calls } = coverage({ 'assets/css/board.css': [extra], 'components/task/TaskCard.vue': [extra] })
    expect(run(['docs/x.md'], input)).toMatchObject({ tier: 'skip', specs: [] })
    expect(run(['assets/css/board.css'], input).specs).not.toContain(extra)
    expect(run(['components/task/TaskCard.vue'], input, { isStyleOnlyVueFile: () => ({ styleOnly: true, failed: false }) }).specs).not.toContain(extra)
    expect(run(['store/tasks.ts'], input, { env: { E2E_GATE: 'full' } })).toMatchObject({ tier: 'full', coverage: null })
    expect(calls).toEqual([])
  })

  it('in the sprint tier, adds record specs except the ones the sprint defers', () => {
    const deferred = 'visual-regression'
    const { input } = coverage({ 'store/tasks.ts': [extra, deferred] })
    const sprint = run(['store/tasks.ts'], input, { base: 'next' })
    expect(sprint.tier).toBe('sprint')
    expect(sprint.specs).toContain(extra)
    expect(sprint.specs).not.toContain(deferred)
    expect(sprint.reason).toMatch(/\+ coverage$/)
  })

  it('a record lookup that throws (a malformed record) is named in the reason and selects as today', () => {
    const without = run(['store/tasks.ts'])
    const broken = run(['store/tasks.ts'], { runId: '1', commit: 'c', specsFor: () => { throw new Error("bad line range 'x'") } })
    expect(broken).toMatchObject({ specs: without.specs, reason: `${without.reason}; coverage failed: bad line range 'x'` })
  })

  it('drops a record spec that no longer exists', () => {
    const result = run(['store/tasks.ts'], coverage({ 'store/tasks.ts': ['deleted-spec'] }).input)
    expect(result.specs).not.toContain('deleted-spec')
    expect(result.coverage).toMatchObject({ specs: 0 })
  })
})

describe('the Linux phase list (#1242)', () => {
  const linux = (config as Config & { linux?: { area: string, specs: string[] } }).linux
  const withList = (specs: string[]) => ({ ...config, linux: { area: 'test', specs } })
  const run = (input: { files?: string[] | null, env?: Record<string, string>, body?: string }, list = linux?.specs ?? []) =>
    selectE2e({ files: input.files ?? null, body: input.body, env: input.env, config: withList(list), existingSpecs, specsImportingHelper: helpers => specsImportingHelpers(helpers, e2eSources) })

  it('lists only specs that exist, each once', () => {
    expect(linux?.specs.length).toBeGreaterThan(0)
    expect(linux!.specs.filter(name => !existingSpecs.includes(name))).toEqual([])
    expect(new Set(linux!.specs).size).toBe(linux!.specs.length)
  })

  it('starts with the specs that went red only on Linux (D3)', () => {
    expect(linux!.specs).toEqual(expect.arrayContaining(['motion-guard', 'ui-catalog', 'all-place', 'scrollbar-gutter']))
  })

  it('selects the chosen specs that are on the list, sorted', () => {
    const decision = run({ files: ['components/settings/DataBackupList.vue'], body: 'E2E-specs: scrollbar-gutter motion-guard' }, ['motion-guard', 'scrollbar-gutter', 'all-place'])
    expect(decision.specs).toEqual(expect.arrayContaining(['motion-guard', 'scrollbar-gutter']))
    expect(decision.linux).toEqual(['motion-guard', 'scrollbar-gutter'])
  })

  it('selects nothing when no chosen spec is on the list', () => {
    expect(run({ files: ['components/settings/DataBackupList.vue'] }, ['all-place']).linux).toEqual([])
  })

  it('selects every list spec for the full tier, and none for a docs-only skip or a style tier without specs', () => {
    expect(run({ files: ['components/settings/DataBackupList.vue'], env: { E2E_GATE: 'full' } }).linux).toEqual([...linux!.specs].sort())
    expect(run({ files: ['docs/README.md'] }).linux).toEqual([])
    expect(selectE2e({ files: ['assets/css/unmapped-x.css'], config: withList(['motion-guard']), existingSpecs }).linux).toEqual([])
  })

  it('selects nothing without a list in the rules', () => {
    const { linux: _, ...bare } = withList([])
    expect(selectE2e({ files: ['components/settings/DataBackupList.vue'], body: 'E2E-specs: motion-guard', config: bare, existingSpecs }).linux).toEqual([])
  })
})
