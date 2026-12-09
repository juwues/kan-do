import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

// Cross-file invariants of the board, the task timers and the desktop shell that no single file shows (#895). Each
// used to be a "never do X elsewhere" line in a `.claude/rules/` file; the mechanism behind each is documented at the
// code the allowlist names. A new caller or writer fails here: route it through the named path, or widen the list on
// purpose. Same scan as `task-source-contracts.test.ts`.

const root = resolve(__dirname, '../..')
const SKIP_DIRS = new Set(['node_modules', 'dist', 'src-tauri', 'tests', 'docs', 'release-notes', 'public', 'scripts', '__tests__', 'types'])

function sourceFiles(dir: string, pattern: RegExp): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name.startsWith('.') || SKIP_DIRS.has(entry.name) ? [] : sourceFiles(path, pattern)
    return pattern.test(entry.name) && !/\.(test|spec)\.ts$/.test(entry.name) ? [path] : []
  })
}

/** Comments removed, so a doc comment that names a call or a selector does not count. */
const withoutComments = (text: string) =>
  text.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')

const read = (file: string) => withoutComments(readFileSync(resolve(root, file), 'utf8'))
const files = sourceFiles(root, /\.(ts|vue|css)$/).map(path => ({ file: relative(root, path), code: withoutComments(readFileSync(path, 'utf8')) }))
const appFiles = files.filter(({ file }) => !file.endsWith('.css'))

/** The app files whose code matches `pattern`. */
const filesMatching = (pattern: RegExp, among = appFiles) => among.filter(({ code }) => pattern.test(code)).map(({ file }) => file).sort()

describe('board places (#354)', () => {
  it('a sheet or the add flow opens under the place\'s base path, never a hard-coded /tasks/… or /all/…', () => {
    // `basePath` / `boardBasePath()` (composables/useBoardPlace.ts) closes the sheet back to the place it was opened on.
    const q = `['"\`]`
    const hardCoded = [
      new RegExp(`(navigateTo|(router|useRouter\\(\\))\\.(push|replace))\\(\\s*${q}/(tasks|all)/`), // a path string
      new RegExp(`\\b(path|to):\\s*${q}/(tasks|all)/`), // a location object or a link item, any key order
      new RegExp(`\\bto=["']\\s*/(tasks|all)/|:to=["']\\s*${q}/(tasks|all)/`), // a template link
    ]
    for (const pattern of hardCoded) expect(filesMatching(pattern), String(pattern)).toEqual([])
  })
})

describe('drag and drop (useBoardDndKit)', () => {
  const dnd = read('composables/useBoardDndKit.ts')

  it('onDragOver writes no store: moves, orders and swaps are written in onDragEnd', () => {
    const start = dnd.indexOf('function onDragOver(')
    const end = dnd.indexOf('function onDragEnd(')
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const over = dnd.slice(start, end)
    expect(over).not.toMatch(/\b\w*[sS]tore\.\w+\(/)
    expect(over).not.toMatch(/\b(useTaskSync|saveRenderedOrder|saveTaskOrder|planTask|unplanTask|swapIntoProgress|moveTask\w*)\(/)
  })

  it('every card and stack registers through useColumnSortable (the sheet\'s checklist rows through useSubtaskSortable, in a provider of their own, #940), and nothing sets a native drag image', () => {
    expect(filesMatching(/\buseSortable\(/)).toEqual(['composables/useColumnSortable.ts', 'composables/useSubtaskSortable.ts'])
    expect(filesMatching(/\bsetDragImage\b/)).toEqual([])
  })

  it('no :has() rooted at the board or <html> (#285: it puts every card in its scope)', () => {
    const rooted = /(^|[\s,{}>+~(])(html|\.board(-container)?)(\[[^\]]*\]|\.[\w-]+)*:has\(/m
    expect(filesMatching(rooted, files)).toEqual([])
  })

  it('no :has() on a card or a part of one (#1135: WebKit restyles every card under it each time a drag moves a card)', () => {
    // the subject compound is a card, its wrapper, its footer or the timebox chip; `.task-list`, `.task-stack` are not
    const onCard = /\.(task|task-wrapper|task-footer|chip|chip-slot)(?![\w-])[^\s,{}>+~]*:has\(/
    expect(filesMatching(onCard, files)).toEqual([])
  })

  it('a list item renders one root node: no <template v-for> around board items (#146)', () => {
    const board = files.filter(({ file }) => file.startsWith('components/board/') || file.startsWith('components/task/'))
    expect(filesMatching(/<template\s+v-for/, board)).toEqual([])
  })
})

describe('mobile board', () => {
  it('the swipe never calls preventDefault (dnd-kit needs the touch)', () => {
    expect(read('composables/useBoardSwipe.ts')).not.toMatch(/preventDefault\(/)
  })
})

describe('task timers (#352, #600, #405)', () => {
  it('only the timer driver arms a timer and starts the after-midnight note', () => {
    expect(filesMatching(/\barmTaskTimer\(/).filter(file => file !== 'lib/taskTimers.ts')).toEqual(['composables/useTaskTimerDriver.ts'])
    expect(filesMatching(/\.beginAfterMidnight\(/)).toEqual(['composables/useTaskTimerDriver.ts'])
  })

  it('work sessions are written only by useWorkSessionTracking (never from tick or addTrackedSeconds)', () => {
    expect(filesMatching(/\.(openWorkSession|extendWorkSession|cutWorkSessions)\(/)).toEqual(['composables/useWorkSessionTracking.ts'])
  })

  it('the pause and resume moves are called only from useNowWindowSync', () => {
    expect(filesMatching(/\b(pause|resume):\s*true\b/)).toEqual(['composables/useNowWindowSync.ts'])
  })
})

describe('desktop shell (#370, #398)', () => {
  it('the context-menu and shortcut listeners never stop propagation (the task card menu listens after them)', () => {
    // The window-drag listener above them swallows its own pointerdown on purpose (lib/windowDrag.ts); the native-feel
    // block starts at the context-menu listener and runs to the end of the plugin.
    const shell = read('plugins/desktop-shell.client.ts')
    const start = shell.indexOf("addEventListener('contextmenu'")
    expect(start).toBeGreaterThan(-1)
    const nativeFeel = shell.slice(start)
    expect(nativeFeel).toMatch(/addEventListener\('keydown'/)
    for (const [file, code] of [['plugins/desktop-shell.client.ts', nativeFeel], ['lib/nativeContextMenu.ts', read('lib/nativeContextMenu.ts')], ['lib/nativeShortcuts.ts', read('lib/nativeShortcuts.ts')]] as const) {
      expect(code, file).not.toMatch(/stop(Immediate)?Propagation\(/)
    }
  })
})
