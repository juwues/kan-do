// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { buildSync } from 'esbuild'
import { afterEach, describe, expect, it } from 'vitest'
import {
  changedLines, chunkIndex, compareMap, loadChunkIndex, CoverageRecorder, coverageSelector, decodeMappings, driftTranslator, executedFlags, executedLines,
  FETCH_THROTTLE_MS, formatRanges, mergeParts, normalizeSource, parseRanges, PIN_MAX_AGE_MS, rangesHit, resolveRecord, specsForChanges,
} from '../../scripts/e2e-coverage.mjs'

// The spec-to-source coverage record of the E2E suite (#1241): recording (source maps, V8 ranges), merge, the gate's
// line lookup and the fetch/cache with its fallbacks.

const root = resolve(__dirname, '../..')
const SCRIPT = resolve(root, 'scripts/e2e-coverage.mjs')
const temps: string[] = []
const tempDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'kd-e2e-coverage-'))
  temps.push(dir)
  return dir
}
afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true })
})

/** A real bundle with a source map: two modules, one with a function the "test" never calls. */
function bundle() {
  const dir = tempDir()
  mkdirSync(join(dir, 'lib'))
  writeFileSync(join(dir, 'lib/math.ts'), [
    'export function used(a: number) {', // 1
    '  const doubled = a * 2', // 2
    '  return doubled + 1', // 3
    '}', // 4
    'export function unused(a: number) {', // 5
    '  const tripled = a * 3', // 6
    '  return tripled - 1', // 7
    '}', // 8
  ].join('\n'))
  writeFileSync(join(dir, 'entry.ts'), [
    "import { used, unused } from './lib/math'", // 1
    'const value = used(20)', // 2
    ';(globalThis as any).result = value', // 3
    ';(globalThis as any).later = unused', // 4
  ].join('\n'))
  const out = buildSync({ entryPoints: [join(dir, 'entry.ts')], bundle: true, write: false, sourcemap: 'external', outfile: join(dir, 'out/chunk.js'), format: 'esm', minify: false })
  const code = out.outputFiles.find(file => file.path.endsWith('.js'))!.text
  const map = JSON.parse(out.outputFiles.find(file => file.path.endsWith('.map'))!.text)
  return { dir, code, map, normalize: (source: string) => normalizeSource(source, dir) }
}

/** The offset range of a function in generated code, from its name to its closing brace. */
function functionRange(code: string, name: string) {
  const start = code.indexOf(`function ${name}(`)
  const end = code.indexOf('}', start) + 1
  return { startOffset: start, endOffset: end }
}

describe('recording: source maps and V8 ranges', () => {
  it('decodes VLQ mappings (generated line/column, source, original line)', () => {
    // segments: [0,0 -> src 0 line 0], [0,4 -> src 0 line 1]; next line [0 -> src 1 line 1]
    expect(decodeMappings('AAAA,IACA;ACAA')).toEqual([[0, 0, 0, 0], [0, 4, 0, 1], [1, 0, 1, 1]])
    expect(decodeMappings('A,AAAA')).toEqual([[0, 0, 0, 0]]) // a one-field segment has no source and is dropped
    expect(() => decodeMappings('AA!A')).toThrow(/invalid source map character/)
  })

  it('maps a real bundle back to its source lines, and keeps only repo files', () => {
    const { code, map, normalize } = bundle()
    const index = chunkIndex(map, code, normalize)
    expect([...index.files].sort()).toEqual(['entry.ts', 'lib/math.ts'])
    // every mapped segment of `tripled` sits on line 6 of lib/math.ts
    const at = code.indexOf('tripled')
    const near = [...index.offsets].map((offset, i) => ({ offset, i })).filter(({ offset }) => offset >= at - 20 && offset <= at)
    expect(near.length).toBeGreaterThan(0)
    expect(index.files[index.file[near.at(-1)!.i]!]).toBe('lib/math.ts')
    expect(index.line[near.at(-1)!.i]).toBe(6)
  })

  it('counts a line executed only when its innermost V8 range ran; the top level is load time, a called function run time', () => {
    const { code, map, normalize } = bundle()
    const index = chunkIndex(map, code, normalize)
    // V8 block coverage: the script ran (count 1), `used` ran, `unused` never did
    const functions = [
      { ranges: [{ startOffset: 0, endOffset: code.length, count: 1 }] },
      { ranges: [{ ...functionRange(code, 'used'), count: 1 }] },
      { ranges: [{ ...functionRange(code, 'unused'), count: 0 }] },
    ]
    const lines = executedLines(index, executedFlags(code.length, functions))
    const math = [...lines.get('lib/math.ts')!.run].sort((a, b) => a - b)
    expect(math).toEqual(expect.arrayContaining([2, 3]))
    expect(math.filter(line => line >= 6 && line <= 7)).toEqual([])
    expect([...lines.get('lib/math.ts')!.load].filter(line => line >= 6 && line <= 7)).toEqual([])
    // the entry's statements run at load, not inside a function
    expect([...lines.get('entry.ts')!.load]).toEqual(expect.arrayContaining([2]))
    expect([...lines.get('entry.ts')!.run]).toEqual([])
  })

  it('applies nested ranges outer first, so an inner block with count 0 overrides its executed function', () => {
    const flags = executedFlags(10, [
      // the script's top level (spans it all; 2 = load time) with a top-level block that never ran
      { ranges: [{ startOffset: 0, endOffset: 10, count: 1 }, { startOffset: 3, endOffset: 6, count: 0 }] },
      // a function inside that block that ran (1 = run time)
      { ranges: [{ startOffset: 4, endOffset: 5, count: 2 }] },
      // a function that never ran
      { ranges: [{ startOffset: 7, endOffset: 9, count: 0 }] },
    ])
    expect([...flags]).toEqual([2, 2, 2, 0, 1, 0, 2, 0, 0, 2])
  })

  it('loads the source map of a chunk without ever throwing: a missing map is no error, a failed fetch or a broken map is one', async () => {
    const { code, map, normalize } = bundle()
    const response = (status: number, body: string) => ({ ok: status >= 200 && status < 300, status, json: async () => JSON.parse(body) })
    const load = (fetchMap: () => Promise<ReturnType<typeof response>>) => loadChunkIndex('http://x/_nuxt/a.js', code, { fetch: fetchMap, normalize })
    const good = await load(async () => response(200, JSON.stringify(map)))
    expect(good).toMatchObject({ mapped: true, error: null })
    expect(good.index!.files.sort()).toEqual(['entry.ts', 'lib/math.ts'])
    // a chunk of bundler runtime only has no map: nothing to record, nothing wrong
    expect(await load(async () => response(404, ''))).toEqual({ index: null, mapped: false, error: null })
    expect(await load(async () => { throw new Error('ECONNRESET') })).toEqual({ index: null, mapped: false, error: 'http://x/_nuxt/a.js.map: ECONNRESET' })
    expect((await load(async () => response(500, ''))).error).toBe('http://x/_nuxt/a.js.map: HTTP 500')
    expect((await load(async () => response(200, '{ not json'))).error).toMatch(/^http:\/\/x\/_nuxt\/a\.js\.map: /)
    expect((await load(async () => response(200, JSON.stringify({ ...map, mappings: 'A!' })))).error).toMatch(/invalid source map character/)
  })

  it('normalises map sources to repo paths and drops node_modules, virtual modules, build output and missing files', () => {
    const exists = (path: string) => ['components/task/TaskCard.vue', 'store/tasks.ts'].includes(path)
    expect(normalizeSource('../../../../components/task/TaskCard.vue', '/repo', exists)).toBe('components/task/TaskCard.vue')
    expect(normalizeSource('../../components/task/TaskCard.vue?vue&type=script&setup=true&lang.ts', '/repo', exists)).toBe('components/task/TaskCard.vue')
    expect(normalizeSource('/repo/store/tasks.ts', '/repo', exists)).toBe('store/tasks.ts')
    expect(normalizeSource('/elsewhere/store/tasks.ts', '/repo', exists)).toBeNull()
    expect(normalizeSource('../../node_modules/vue/dist/vue.js', '/repo', () => true)).toBeNull()
    expect(normalizeSource('virtual:nuxt:%23build%2Fui%2Fbutton.ts', '/repo', () => true)).toBeNull()
    expect(normalizeSource('\0plugin-vue:export-helper', '/repo', () => true)).toBeNull()
    expect(normalizeSource('../.e2e-build/3103/nuxt/app.config.mjs', '/repo', () => true)).toBeNull()
    expect(normalizeSource('../../pages/gone.vue', '/repo', exists)).toBeNull()
  })

  it('formats and parses line ranges, and refuses malformed ones', () => {
    expect(formatRanges([9, 1, 2, 3, 4, 3, 11])).toBe('1-4,9,11')
    expect(parseRanges('1-4,9')).toEqual([[1, 4], [9, 9]])
    expect(parseRanges('')).toEqual([])
    expect(() => parseRanges('4-1')).toThrow(/bad line range/)
    expect(() => parseRanges('a')).toThrow(/bad line range/)
    expect(rangesHit('1-4,9', [5, 9])).toBe(true)
    expect(rangesHit('1-4,9', [5, 8])).toBe(false)
  })

  it('a recorder unions a spec over its tests and serialises a part', () => {
    const recorder = new CoverageRecorder({ commit: 'abc', shard: { current: 2, total: 3 } })
    const lines = (run: number[], load: number[] = []) => ({ run: new Set(run), load: new Set(load) })
    recorder.add('board', new Map([['store/tasks.ts', lines([1, 2], [20])]]))
    recorder.add('board', new Map([['store/tasks.ts', lines([3, 10])], ['lib/a.ts', lines([5])], ['lib/consts.ts', lines([], [1, 2])]]))
    recorder.add('sheet', new Map([['store/tasks.ts', lines([], [21])]]))
    recorder.partial.add('board')
    recorder.bundled.add('lib/b.ts')
    expect(recorder.toPart()).toEqual({
      version: 1, kind: 'part', commit: 'abc', shard: { current: 2, total: 3 },
      // `sheet` only loaded store/tasks.ts: an entry without run-time lines
      specs: { board: { 'lib/a.ts': '5', 'lib/consts.ts': '', 'store/tasks.ts': '1-3,10' }, sheet: { 'store/tasks.ts': '' } },
      toplevel: { 'lib/consts.ts': '1-2', 'store/tasks.ts': '20-21' },
      partial: ['board'], bundled: ['lib/b.ts'],
    })
  })
})

const part = (shard: number | null, specs: Record<string, Record<string, string>>, extra: Record<string, unknown> = {}) => ({
  version: 1, kind: 'part', commit: 'c0ffee', shard: shard === null ? null : { current: shard, total: 2 }, specs, partial: [], bundled: [], ...extra,
})

describe('merge: parts -> record', () => {
  it('unions the same spec across parts and lists every recorded file as bundled', () => {
    const record = mergeParts([
      { name: 'a', data: part(1, { board: { 'store/tasks.ts': '1-3' } }, { bundled: ['lib/never.ts'], toplevel: { 'store/tasks.ts': '30' } }) },
      { name: 'b', data: part(2, { board: { 'store/tasks.ts': '3-5' }, sheet: { 'components/X.vue': '7', 'lib/c.ts': '' } }, { partial: ['sheet'], toplevel: { 'store/tasks.ts': '31', 'lib/c.ts': '1' } }) },
    ], { shards: 2, runId: '42', now: new Date('2026-12-14T00:00:00Z') })
    expect(record).toEqual({
      version: 1, commit: 'c0ffee', runId: '42', createdAt: '2026-12-14T00:00:00.000Z',
      specs: ['board', 'sheet'], partial: ['sheet'], bundled: ['components/X.vue', 'lib/c.ts', 'lib/never.ts', 'store/tasks.ts'],
      files: { 'components/X.vue': { sheet: '7' }, 'lib/c.ts': { sheet: '' }, 'store/tasks.ts': { board: '1-5' } },
      toplevel: { 'lib/c.ts': '1', 'store/tasks.ts': '30-31' },
    })
  })

  it('refuses no parts, a wrong version or shape, parts of two commits, and a missing or foreign shard', () => {
    expect(() => mergeParts([])).toThrow(/no coverage parts/)
    expect(() => mergeParts([{ name: 'p.json', data: { ...part(1, {}), version: 2 } }])).toThrow(/unreadable coverage part p.json/)
    expect(() => mergeParts([{ name: 'p.json', data: 'nonsense' }])).toThrow(/unreadable coverage part p.json/)
    expect(() => mergeParts([{ name: 'a', data: part(1, {}) }, { name: 'b', data: part(2, {}, { commit: 'other' }) }])).toThrow(/different commits/)
    expect(() => mergeParts([{ name: 'a', data: part(1, {}) }], { shards: 2 })).toThrow(/missing for shard\(s\) 2 of 2/)
    expect(() => mergeParts([{ name: 'a', data: part(null, {}) }], { shards: 2 })).toThrow(/not one of 2 shards/)
    expect(() => mergeParts([{ name: 'a', data: part(1, {}, { shard: { current: 1, total: 3 } }) }], { shards: 2 })).toThrow(/not one of 2 shards/)
  })

  it('the CLI writes the record atomically, and writes nothing when a part is missing or unreadable', () => {
    const dir = tempDir()
    const parts = join(dir, 'parts')
    mkdirSync(parts)
    writeFileSync(join(parts, 'part-1.json'), JSON.stringify(part(1, { board: { 'a.ts': '1' } })))
    const out = join(dir, 'record.json')
    const run = (...args: string[]) => execFileSync('node', [SCRIPT, 'merge', ...args], { encoding: 'utf8', stdio: 'pipe' })
    expect(() => run('--shards', '2', '-o', out, parts)).toThrow(/missing for shard/)
    expect(existsSync(out)).toBe(false)
    writeFileSync(join(parts, 'part-2.json'), '{ not json')
    expect(() => run('--shards', '2', '-o', out, parts)).toThrow(/unreadable coverage part/)
    expect(existsSync(out)).toBe(false)
    writeFileSync(join(parts, 'part-2.json'), JSON.stringify(part(2, { sheet: { 'b.ts': '2' } })))
    writeFileSync(out, 'old content')
    run('--shards', '2', '--run-id', '7', '-o', out, parts)
    const record = JSON.parse(readFileSync(out, 'utf8'))
    expect(record).toMatchObject({ runId: '7', specs: ['board', 'sheet'], files: { 'a.ts': { board: '1' }, 'b.ts': { sheet: '2' } } })
    expect(readdirSync(dir).filter(name => name.endsWith('.tmp'))).toEqual([])
  })
})

describe('gate: changed lines -> specs', () => {
  const diff = [
    'diff --git a/lib/a.ts b/lib/a.ts',
    '--- a/lib/a.ts',
    '+++ b/lib/a.ts',
    '@@ -3,2 +3,2 @@',
    '@@ -10,0 +11,4 @@',
    '@@ -0,0 +1 @@',
    'diff --git a/lib/gone.ts b/lib/gone.ts',
    'deleted file mode 100644',
    '--- a/lib/gone.ts',
    '+++ /dev/null',
    '@@ -1,5 +0,0 @@',
    'diff --git a/lib/new.ts b/lib/new.ts',
    '--- /dev/null',
    '+++ b/lib/new.ts',
    '@@ -0,0 +1,3 @@',
  ].join('\n')

  it('reads ---/+++ as file headers only before the first hunk: a removed "-- x" line is content', () => {
    const text = ['diff --git a/q.sql b/q.sql', '--- a/q.sql', '+++ b/q.sql', '@@ -4,2 +4 @@', '--- a removed SQL comment', '-select 1', '+++ an added line that starts with ++'].join('\n')
    expect([...changedLines(text)]).toEqual([['q.sql', { lines: [4, 5], neighbours: [], deleted: false, added: false }]])
  })

  it('reads the base-side lines of a -U0 diff: a change its lines, an insertion its two neighbours, a deleted file as deleted', () => {
    const changes = changedLines(diff)
    expect(changes.get('lib/a.ts')).toEqual({ lines: [3, 4], neighbours: [10, 11, 1], deleted: false, added: false })
    expect(changes.get('lib/gone.ts')).toMatchObject({ deleted: true })
    expect(changes.get('lib/new.ts')).toMatchObject({ added: true, lines: [], neighbours: [1] })
  })

  it('translates merge-base lines to the record commit; a line rewritten since stands for the lines its hunk replaced', () => {
    // since the record: 2 lines inserted after line 4, line 20 replaced by 3 lines, line 30 deleted (git: after new line 33)
    const translate = driftTranslator(['@@ -4,0 +5,2 @@', '@@ -20 +23,3 @@', '@@ -30 +33,0 @@'].join('\n'))
    expect(translate(3)).toEqual([3])
    expect(translate(5)).toEqual([4, 5]) // inserted since the record: its two neighbours there
    expect(translate(7)).toEqual([5])
    expect(translate(22)).toEqual([20])
    expect(translate(24)).toEqual([20]) // inside the 3 lines that replaced record line 20
    expect(translate(26)).toEqual([22])
    expect(translate(33)).toEqual([29]) // the deletion follows new line 33, so it does not move that line
    expect(translate(34)).toEqual([31])
    expect(driftTranslator('')(12)).toEqual([12])
    expect(driftTranslator('@@ -0,0 +1,2 @@')(1)).toEqual([1]) // inserted at the top: only the line after it
  })

  const record = {
    bundled: ['lib/a.ts', 'lib/dead.ts', 'lib/gone.ts'],
    files: {
      'lib/a.ts': { board: '1-4', sheet: '10-12', palette: '40-50' },
      'lib/gone.ts': { board: '1', sheet: '2' },
    },
  }

  it('selects the specs that ran a changed line; unknown files are unrecorded, deleted and untranslatable files file level', () => {
    const changes = changedLines(diff)
    changes.set('server/api/x.ts', { lines: [1], neighbours: [], deleted: false, added: false })
    changes.set('lib/dead.ts', { lines: [3], neighbours: [], deleted: false, added: false })
    const result = specsForChanges(record, changes, () => line => [line])
    expect(result).toEqual({ specs: ['board', 'sheet'], unrecorded: ['lib/new.ts', 'server/api/x.ts'], fileLevel: ['lib/gone.ts'] })
    // a line rewritten since the record stands for the record lines it replaced
    expect(specsForChanges(record, new Map([['lib/a.ts', { lines: [3], neighbours: [], deleted: false }]]), () => () => [11, 41])).toEqual({ specs: ['palette', 'sheet'], unrecorded: [], fileLevel: [] })
    // no translation possible (record commit unknown): file level
    expect(specsForChanges(record, new Map([['lib/a.ts', { lines: [41], neighbours: [], deleted: false }]]), () => null).fileLevel).toEqual(['lib/a.ts'])
  })

  it('a changed top-level line selects the specs that ran the file, or every loader of a data-only file; an insertion at the top level none', () => {
    const top = {
      bundled: ['lib/glide.ts', 'app.config.ts'],
      files: {
        'lib/glide.ts': { board: '', sheet: '', stats: '40-60', palette: '70-80' },
        'app.config.ts': { board: '', sheet: '' },
      },
      toplevel: { 'lib/glide.ts': '30-35', 'app.config.ts': '1-20' },
    }
    const one = (file: string, change: { lines: number[], neighbours?: number[] }) => specsForChanges(top, new Map([[file, { deleted: false, neighbours: [], ...change }]]), () => line => [line]).specs
    // a constant of a module with functions: the specs that ran its functions, not the ones that only loaded it
    expect(one('lib/glide.ts', { lines: [32] })).toEqual(['palette', 'stats'])
    // a line inserted between two constants: nothing by itself
    expect(one('lib/glide.ts', { lines: [], neighbours: [32, 33] })).toEqual([])
    // a line inserted inside a function: the specs that ran it
    expect(one('lib/glide.ts', { lines: [], neighbours: [45, 46] })).toEqual(['stats'])
    // a data-only module (no function of it ran anywhere): every spec that loaded it
    expect(one('app.config.ts', { lines: [5] })).toEqual(['board', 'sheet'])
  })

  it('reads a real repository: lines shifted since the record still hit, a line rewritten since falls back to file level', () => {
    const dir = tempDir()
    const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim()
    git('init', '-q', '-b', 'main')
    git('config', 'user.email', 't@example.com')
    git('config', 'user.name', 't')
    const lines = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`)
    writeFileSync(join(dir, 'a.ts'), lines.join('\n'))
    git('add', '.')
    git('commit', '-qm', 'record')
    const recordCommit = git('rev-parse', 'HEAD')
    // main moves on: 3 lines inserted at the top, line 20 rewritten
    const moved = ['new 1', 'new 2', 'new 3', ...lines]
    moved[22] = 'line 20 rewritten'
    writeFileSync(join(dir, 'a.ts'), moved.join('\n'))
    git('commit', '-qam', 'main moves')
    git('checkout', '-qb', 'pr')
    const pr = [...moved]
    pr[12] = 'line 10 changed by the PR' // base line 13 = record line 10
    writeFileSync(join(dir, 'a.ts'), pr.join('\n'))
    git('commit', '-qam', 'pr')
    const rec = { commit: recordCommit, bundled: ['a.ts'], files: { 'a.ts': { board: '10', sheet: '13', palette: '20' } } }
    const select = coverageSelector(rec, 'main', 'HEAD', dir)
    expect(select(['a.ts'])).toMatchObject({ specs: ['board'], fileLevel: [], note: '' })
    // the PR touches the line main rewrote since the record: it stands for record line 20, not the whole file
    pr[22] = 'line 20 changed again'
    writeFileSync(join(dir, 'a.ts'), pr.join('\n'))
    git('commit', '-qam', 'pr 2')
    expect(coverageSelector(rec, 'main', 'HEAD', dir)(['a.ts'])).toMatchObject({ specs: ['board', 'palette'], fileLevel: [] })
    // a record commit git does not have (and cannot fetch: no remote): file level for every file, said in the note
    const unknown = coverageSelector({ ...rec, commit: '0'.repeat(40) }, 'main', 'HEAD', dir)(['a.ts'])
    expect(unknown).toMatchObject({ fileLevel: ['a.ts'], note: 'coverage: record commit unknown, file level' })
    // no merge base: nothing selected, every file failed
    expect(coverageSelector(rec, 'no-such-branch', 'HEAD', dir)(['a.ts'])).toMatchObject({ specs: [], failed: ['a.ts'] })
  })

  it('reads a drift diff whose content lines look like file headers (`--- x`, `+++ x`) as content', () => {
    const dir = tempDir()
    const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim()
    git('init', '-q', '-b', 'main')
    git('config', 'user.email', 't@example.com')
    git('config', 'user.name', 't')
    const lines = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`)
    lines[1] = '-- a comment main removes'
    writeFileSync(join(dir, 'a.ts'), lines.join('\n'))
    git('add', '.')
    git('commit', '-qm', 'record')
    const recordCommit = git('rev-parse', 'HEAD')
    // main drops record line 2 (diff: `--- a comment…`) and adds `++ x`, `++ y` on top (diff: `+++ x`): record line 20 is base line 21
    const moved = ['++ x', '++ y', ...lines.filter((_, i) => i !== 1)]
    writeFileSync(join(dir, 'a.ts'), moved.join('\n'))
    git('commit', '-qam', 'main moves')
    git('checkout', '-qb', 'pr')
    const pr = [...moved]
    pr[20] = 'line 20 changed by the PR'
    writeFileSync(join(dir, 'a.ts'), pr.join('\n'))
    git('commit', '-qam', 'pr')
    const rec = { commit: recordCommit, bundled: ['a.ts'], files: { 'a.ts': { board: '20', sheet: '21' } } }
    expect(coverageSelector(rec, 'main', 'HEAD', dir)(['a.ts'])).toMatchObject({ specs: ['board'], fileLevel: [], note: '' })
  })
})

describe('fetch: resolveRecord', () => {
  const HEAD = 'a'.repeat(40)
  const validRecord = (commit = 'c0ffee') => ({ version: 1, commit, runId: null, createdAt: '', specs: ['board'], partial: [], bundled: ['a.ts'], files: { 'a.ts': { board: '1' } } })
  const artifacts = (runId = 900) => JSON.stringify({ artifacts: [
    { name: 'e2e-coverage', expired: false, created_at: '2026-12-14T10:00:00Z', workflow_run: { id: runId, head_branch: 'main' } },
    { name: 'e2e-coverage', expired: false, created_at: '2026-12-14T11:00:00Z', workflow_run: { id: 999, head_branch: 'feature' } },
    { name: 'e2e-coverage', expired: true, created_at: '2026-12-14T12:00:00Z', workflow_run: { id: 1000, head_branch: 'main' } },
  ] })
  /** A fake `gh`: records its calls; `download` writes the given record text into the target directory. */
  const fakeGh = (opts: { list?: string | Error, download?: string | Error }) => {
    const calls: string[][] = []
    const gh = (args: string[]) => {
      calls.push(args)
      if (args[0] === 'api') {
        if (opts.list instanceof Error) throw opts.list
        return opts.list ?? artifacts()
      }
      if (args[0] === 'run' && args[1] === 'download') {
        if (opts.download instanceof Error) throw opts.download
        writeFileSync(join(args[args.indexOf('-D') + 1]!, 'e2e-coverage.json'), opts.download ?? JSON.stringify(validRecord()))
        return ''
      }
      throw new Error(`unexpected gh ${args.join(' ')}`)
    }
    return { gh, calls }
  }

  it('E2E_COVERAGE_RECORD=off or a file overrides everything, without gh', () => {
    const dir = tempDir()
    const { gh, calls } = fakeGh({})
    expect(resolveRecord({ cacheDir: dir, gh, env: { E2E_COVERAGE_RECORD: 'off' } })).toEqual({ record: null, runId: null, cause: 'E2E_COVERAGE_RECORD=off' })
    writeFileSync(join(dir, 'r.json'), JSON.stringify({ ...validRecord(), runId: '5' }))
    expect(resolveRecord({ cacheDir: dir, gh, env: { E2E_COVERAGE_RECORD: join(dir, 'r.json') } })).toMatchObject({ runId: '5', cause: '' })
    expect(resolveRecord({ cacheDir: dir, gh, env: { E2E_COVERAGE_RECORD: join(dir, 'missing.json') } })).toMatchObject({ record: null, cause: expect.stringMatching(/unreadable record/) })
    expect(calls).toEqual([])
  })

  it('downloads the newest record of main once, caches and pins it; a newer record never changes the pinned head', () => {
    const dir = tempDir()
    const first = fakeGh({})
    const got = resolveRecord({ head: HEAD, cacheDir: dir, gh: first.gh, now: 1_000_000 })
    expect(got).toMatchObject({ runId: '900', cause: '', record: { commit: 'c0ffee', runId: '900' } })
    expect(first.calls.map(call => call.slice(0, 2).join(' '))).toEqual(['api repos/{owner}/{repo}/actions/artifacts?name=e2e-coverage&per_page=20', 'run download'])
    expect(readFileSync(join(dir, 'pins', HEAD), 'utf8').trim()).toBe('900')
    // a later run 950 published a newer record: the pinned head keeps 900 without any gh call
    const later = fakeGh({ list: artifacts(950), download: JSON.stringify(validRecord('newer')) })
    expect(resolveRecord({ head: HEAD, cacheDir: dir, gh: later.gh, now: 1_000_000 + FETCH_THROTTLE_MS + 1 })).toMatchObject({ runId: '900', record: { commit: 'c0ffee' } })
    expect(later.calls).toEqual([])
    // another head gets the newer one, and the same run is not downloaded twice
    const other = 'b'.repeat(40)
    expect(resolveRecord({ head: other, cacheDir: dir, gh: later.gh, now: 1_000_000 + FETCH_THROTTLE_MS + 1 })).toMatchObject({ runId: '950', record: { commit: 'newer' } })
    expect(resolveRecord({ head: 'c'.repeat(40), cacheDir: dir, gh: later.gh, now: 1_000_000 + 2 * FETCH_THROTTLE_MS + 2 })).toMatchObject({ runId: '950' })
    expect(later.calls.filter(call => call[0] === 'run')).toHaveLength(1)
  })

  it('checks the network at most once per throttle window and then uses the cache', () => {
    const dir = tempDir()
    const { gh, calls } = fakeGh({})
    resolveRecord({ cacheDir: dir, gh, now: 5_000_000 })
    const before = calls.length
    expect(resolveRecord({ cacheDir: dir, gh, now: 5_000_000 + 1000 })).toMatchObject({ runId: '900' })
    expect(calls.length).toBe(before)
  })

  it('falls back to the newest valid cache on every failure, else to no record, naming the cause; nothing throws', () => {
    const dir = tempDir()
    // nothing cached yet
    expect(resolveRecord({ cacheDir: dir, gh: fakeGh({ list: new Error('gh: not logged in') }).gh, now: 1 })).toMatchObject({ record: null, cause: 'gh failed: gh: not logged in' })
    expect(resolveRecord({ cacheDir: dir, gh: fakeGh({ list: JSON.stringify({ artifacts: [] }) }).gh, now: 2 })).toMatchObject({ record: null, cause: 'no e2e-coverage artifact on main' })
    const noThrottle = FETCH_THROTTLE_MS + 10
    expect(resolveRecord({ cacheDir: dir, gh: fakeGh({ download: '{ corrupt' }).gh, now: 2 + noThrottle })).toMatchObject({ record: null, cause: 'artifact of run 900 holds no valid record' })
    expect(resolveRecord({ cacheDir: dir, gh: fakeGh({ download: new Error('network down') }).gh, now: 2 + 2 * noThrottle })).toMatchObject({ record: null, cause: 'download of run 900 failed: network down' })
    // a good cache exists: offline uses it
    writeFileSync(join(dir, '800.json'), JSON.stringify(validRecord('cached')))
    writeFileSync(join(dir, '850.json'), '{ corrupt cache')
    expect(resolveRecord({ cacheDir: dir, gh: fakeGh({ list: new Error('offline') }).gh, now: 2 + 3 * noThrottle })).toMatchObject({ runId: '800', record: { commit: 'cached' }, cause: '' })
    // a corrupt pinned file: the pin is ignored and the newest valid record is used
    mkdirSync(join(dir, 'pins'), { recursive: true })
    writeFileSync(join(dir, 'pins', HEAD), '850\n')
    expect(resolveRecord({ head: HEAD, cacheDir: dir, gh: fakeGh({ list: new Error('offline') }).gh, now: 2 + 4 * noThrottle })).toMatchObject({ runId: '800' })
  })

  it('removes pins older than 14 days and keeps only the newest records besides the pinned ones', () => {
    const dir = tempDir()
    mkdirSync(join(dir, 'pins'))
    for (const run of ['100', '200', '300', '400']) writeFileSync(join(dir, `${run}.json`), JSON.stringify(validRecord()))
    const now = Date.now()
    writeFileSync(join(dir, 'pins', 'old'), '100\n')
    utimesSync(join(dir, 'pins', 'old'), (now - PIN_MAX_AGE_MS - 1000) / 1000, (now - PIN_MAX_AGE_MS - 1000) / 1000)
    writeFileSync(join(dir, 'pins', 'young'), '200\n')
    resolveRecord({ cacheDir: dir, gh: fakeGh({ list: new Error('offline') }).gh, now })
    expect(readdirSync(join(dir, 'pins'))).toEqual(['young'])
    expect(readdirSync(dir).filter(name => name.endsWith('.json')).sort()).toEqual(['200.json', '300.json', '400.json'])
  })
})

describe('compare: map rules vs. the record', () => {
  it('lists, per rule, the named specs that ran but never executed a file of the rule, and the specs the record adds', () => {
    const record = { specs: ['board', 'sheet', 'palette'], files: { 'components/task/A.vue': { board: '1', palette: '2' }, 'store/x.ts': { sheet: '1' } } }
    const config = { map: [
      { area: 'task', paths: ['components/task/**'], specs: ['board', 'sheet', 'never-recorded'] },
      { area: 'store', paths: ['store/**'], specs: ['sheet'] },
    ] }
    expect(compareMap(record, config)).toEqual([
      { rule: 0, area: 'task', files: 1, gaps: ['sheet'], extra: ['palette'] },
      { rule: 1, area: 'store', files: 1, gaps: [], extra: [] },
    ])
  })
})
