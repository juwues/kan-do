#!/usr/bin/env node
/**
 * Spec-to-source coverage record of the E2E suite (#1241): which source lines each spec executes, so the pre-merge gate
 * (`scripts/e2e-gate.mjs`) adds every spec that ran a changed line, on top of the hand-written map of
 * `.claude/hooks/e2e-gate.json` (the union only grows the selection; the map stays).
 *
 * Recording: with `E2E_COVERAGE=1` the E2E build emits hidden client source maps (`nuxt.config.ts`) and the fixture of
 * `tests/e2e/helpers/test.ts` takes Chromium's V8 block coverage of every page. Per test it maps the executed ranges
 * through the source maps to `repo file:line` (`chunkIndex`, `executedFlags`, `executedLines`), unions them per spec and
 * writes one part file per worker into `E2E_COVERAGE_DIR` (default `tests/e2e/coverage-parts/`). `merge` joins the
 * parts of every shard into the record; CI's push run on `main` publishes it as the artifact `e2e-coverage`
 * (`.github/workflows/ci.yml`).
 *
 * Record: `{ version, commit, runId, createdAt, specs, partial, bundled, files: { <path>: { <spec>: "1-4,9" } }, toplevel: { <path>: "1-3" } }`:
 * `files` holds the lines each spec ran inside a function (`""` = it only loaded the file), `toplevel` the lines a file's
 * module top level ran at load (constants, a component's options object), the same for every spec that loads it.
 * `specs` = every spec that recorded at least one test (a spec whose tests all skipped, e.g. `visual-regression` in CI,
 * is absent); `partial` = specs whose coverage of a page could not be read (a page closed by the app); `bundled` = every
 * repo file the loaded chunks' source maps name, executed or not.
 *
 * Gate side: `resolveRecord` finds the record (the newest `e2e-coverage` artifact of `main`, cached in
 * `<git common dir>/e2e-coverage/`, pinned per PR head so a newer record never changes a head's selection or stamp key);
 * `coverageSelector` reads the changed base-side lines of the PR (`git diff -U0 <merge base> <head>`), translates them to
 * the record's commit (`git diff -U0 <record commit> <merge base>`, `driftTranslator`) and returns the specs that executed one.
 *
 * CLI:
 *   `node scripts/e2e-coverage.mjs merge [--shards <n>] -o <record.json> <part or dir>...`  -> writes the record (atomic)
 *   `node scripts/e2e-coverage.mjs fetch [<head sha>]`                                       -> prints `{ runId, commit, path, cause }`
 *   `node scripts/e2e-coverage.mjs compare [<record.json>]`                                  -> map rules vs. the record (evidence for pruning)
 *   `node scripts/e2e-coverage.mjs select <record.json> <base ref> <head> <file>...`        -> the record's specs for those files
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, matchesGlob, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
export const RECORD_VERSION = 1
export const ARTIFACT_NAME = 'e2e-coverage'
export const RECORD_FILE = 'e2e-coverage.json'
/** A fetch within this window of the last network check uses the cache only. */
export const FETCH_THROTTLE_MS = 10 * 60 * 1000
/** Pins of PR heads older than this are removed. */
export const PIN_MAX_AGE_MS = 14 * 24 * 3600 * 1000
/** Cached records kept besides the pinned ones. */
const KEEP_RECORDS = 2

// ---------------------------------------------------------------------------------------------------------------------
// Recording: V8 ranges -> source lines

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const BASE64_VALUE = new Int8Array(128).fill(-1)
for (let i = 0; i < BASE64.length; i++) BASE64_VALUE[BASE64.charCodeAt(i)] = i

/**
 * Decodes the `mappings` of a source map (v3) into segments. Each segment is `[generatedLine (0-based), generatedColumn,
 * sourceIndex, originalLine (0-based)]`; segments without a source are dropped.
 * @param {string} mappings
 * @returns {number[][]}
 */
export function decodeMappings(mappings) {
  const out = []
  let line = 0
  let column = 0
  let source = 0
  let originalLine = 0
  const fields = []
  let value = 0
  let shift = 0
  const flush = () => {
    if (fields.length === 0) return
    column += fields[0]
    if (fields.length >= 4) {
      source += fields[1]
      originalLine += fields[2]
      out.push([line, column, source, originalLine])
    }
    fields.length = 0
  }
  for (let i = 0; i < mappings.length; i++) {
    const code = mappings.charCodeAt(i)
    if (code === 59 /* ; */) {
      flush()
      line++
      column = 0
      continue
    }
    if (code === 44 /* , */) {
      flush()
      continue
    }
    const digit = BASE64_VALUE[code] ?? -1
    if (digit === -1) throw new Error(`invalid source map character '${mappings[i]}'`)
    value += (digit & 31) << shift
    if (digit & 32) {
      shift += 5
    } else {
      fields.push(value & 1 ? -(value >>> 1) : value >>> 1)
      value = 0
      shift = 0
    }
  }
  flush()
  return out
}

/**
 * The repo-relative path of a source-map source, or `null` for anything that is not a repo file: `node_modules`,
 * virtual modules, the build's own generated files, files that do not exist in the checkout.
 * @param {string} source a `sources` entry (relative to the map, or absolute)
 * @param {string} [root] repo root
 * @param {(path: string) => boolean} [exists] whether a repo-relative path exists
 */
export function normalizeSource(source, root = ROOT, exists = path => existsSync(join(root, path))) {
  if (!source || source.includes('\0') || /^(virtual:|data:|webpack:|\/@id\/|\/__)/.test(source)) return null
  let path = source.replace(/[?#].*$/, '').replace(/\\/g, '/')
  if (path.startsWith('file://')) path = fileURLToPath(path)
  if (isAbsolute(path)) {
    const rel = relative(root, path)
    if (rel.startsWith('..') || isAbsolute(rel)) return null
    path = rel.replace(/\\/g, '/')
  } else {
    path = path.replace(/^(\.\.?\/)+/, '')
    // a map that climbs above the repo and back down (`../../private/var/…/repo/x.ts`): drop the repo's own path
    for (const base of repoPrefixes(root)) {
      if (path.startsWith(base)) {
        path = path.slice(base.length)
        break
      }
    }
  }
  if (!path || /(^|\/)node_modules\//.test(path) || /^(\.e2e-build|\.nuxt|\.output|dist)\//.test(path)) return null
  return exists(path) ? path : null
}

/** The repo root as a relative prefix (`Users/me/repo/`), also its real path (macOS `/var` is `/private/var`). */
function repoPrefixes(root) {
  const prefixes = new Set([root])
  try {
    prefixes.add(realpathSync(root))
  } catch {
    // root missing: only the given path
  }
  return [...prefixes].map(path => `${path.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/?$/, '/')}`)
}

/** Offsets of each line's first character (line 0 at offset 0). */
export function lineStarts(text) {
  const starts = [0]
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1)
  return Int32Array.from(starts)
}

/**
 * Index of one generated chunk: per mapping segment its offset in the chunk, its repo file (index into `files`) and its
 * original line (1-based). Built once per chunk and worker.
 * @param {{ sources: string[], sourceRoot?: string, mappings: string }} map parsed source map of the chunk
 * @param {string} code the chunk's text, as V8 saw it
 * @param {(source: string) => string | null} normalize
 * @returns {{ files: string[], offsets: Int32Array, file: Int32Array, line: Int32Array }}
 */
export function chunkIndex(map, code, normalize) {
  const starts = lineStarts(code)
  const root = map.sourceRoot ? `${map.sourceRoot.replace(/\/?$/, '/')}` : ''
  /** source index -> index into `files`, -1 when not a repo file */
  const fileOf = map.sources.map(() => -1)
  const files = []
  map.sources.forEach((source, i) => {
    const path = normalize(`${root}${source ?? ''}`)
    if (path === null) return
    let at = files.indexOf(path)
    if (at === -1) at = files.push(path) - 1
    fileOf[i] = at
  })
  const offsets = []
  const file = []
  const line = []
  for (const [genLine, genColumn, source, origLine] of decodeMappings(map.mappings)) {
    const at = fileOf[source]
    if (at === undefined || at === -1 || genLine >= starts.length) continue
    offsets.push(starts[genLine] + genColumn)
    file.push(at)
    line.push(origLine + 1)
  }
  return { files, offsets: Int32Array.from(offsets), file: Int32Array.from(file), line: Int32Array.from(line) }
}

/**
 * The index of one chunk from its source map at `<chunk url>.map` (#1241). Never throws: a chunk without a map (bundler
 * runtime only, no repo source) is `{ index: null, mapped: false, error: null }`; a failed fetch, a non-404 HTTP error or
 * a broken map is an `error` (the caller marks the spec partial and may retry the chunk for a later test).
 * @param {string} url the chunk's URL as V8 reports it
 * @param {string} source the chunk's text
 * @param {{ fetch: (url: string) => Promise<{ ok: boolean, status: number, json: () => Promise<any> }>, normalize: (source: string) => string | null }} deps
 * @returns {Promise<{ index: ReturnType<typeof chunkIndex> | null, mapped: boolean, error: string | null }>}
 */
export async function loadChunkIndex(url, source, { fetch, normalize }) {
  const mapUrl = `${url.replace(/[?#].*$/, '')}.map`
  try {
    const response = await fetch(mapUrl)
    if (response.status === 404) return { index: null, mapped: false, error: null }
    if (!response.ok) return { index: null, mapped: false, error: `${mapUrl}: HTTP ${response.status}` }
    return { index: chunkIndex(await response.json(), source, normalize), mapped: true, error: null }
  } catch (error) {
    return { index: null, mapped: false, error: `${mapUrl}: ${error instanceof Error ? error.message : error}` }
  }
}

/** `executedFlags`: not executed, executed inside a function (run time), executed by the script's top level (load time). */
export const NOT_RUN = 0
export const RUN = 1
export const LOAD = 2

/**
 * Which characters of a script ran, from V8 block coverage (`Profiler.takePreciseCoverage` with `detailed: true`, the
 * shape of Playwright's `stopJSCoverage` entries): ranges nest, and a character counts as executed when the innermost
 * range that contains it has a count above 0. Ranges are applied outer first, so an inner range overrides its container.
 * The script's own top level (the function whose first range spans the whole script) is `LOAD`: a bundle evaluates every
 * module's top level (constants, a component's options object) when its chunk loads, so those lines say only that a
 * spec loaded the file, not that it used it. Code inside any other function is `RUN`.
 * @param {number} length the script's length
 * @param {{ ranges: { startOffset: number, endOffset: number, count: number }[] }[]} functions
 * @returns {Uint8Array} `NOT_RUN`, `RUN` or `LOAD` per character
 */
export function executedFlags(length, functions) {
  const flags = new Uint8Array(length)
  const ranges = []
  for (const fn of functions) {
    const first = fn.ranges[0]
    const top = !!first && first.startOffset <= 0 && first.endOffset >= length
    for (const range of fn.ranges) ranges.push({ range, kind: top ? LOAD : RUN })
  }
  ranges.sort((a, b) => a.range.startOffset - b.range.startOffset || b.range.endOffset - a.range.endOffset)
  for (const { range, kind } of ranges) flags.fill(range.count > 0 ? kind : NOT_RUN, Math.max(0, range.startOffset), Math.min(length, range.endOffset))
  return flags
}

/**
 * Adds the executed lines of one chunk to `into`: repo file -> the 1-based lines run inside a function (`run`) and the
 * lines run by the top level at load (`load`). A file with only load lines was loaded but none of its code was called.
 * @param {ReturnType<typeof chunkIndex>} index
 * @param {Uint8Array} flags
 * @param {Map<string, { run: Set<number>, load: Set<number> }>} into
 */
export function executedLines(index, flags, into = new Map()) {
  for (let i = 0; i < index.offsets.length; i++) {
    const kind = flags[index.offsets[i]]
    if (kind !== RUN && kind !== LOAD) continue
    const path = index.files[index.file[i]]
    let lines = into.get(path)
    if (!lines) into.set(path, lines = { run: new Set(), load: new Set() })
    lines[kind === RUN ? 'run' : 'load'].add(index.line[i])
  }
  return into
}

/** Sorted 1-based lines -> `"1-4,9"`. */
export function formatRanges(lines) {
  const sorted = [...new Set(lines)].filter(n => Number.isInteger(n) && n > 0).sort((a, b) => a - b)
  const parts = []
  for (let i = 0; i < sorted.length;) {
    let j = i
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++
    parts.push(i === j ? `${sorted[i]}` : `${sorted[i]}-${sorted[j]}`)
    i = j + 1
  }
  return parts.join(',')
}

/** `"1-4,9"` -> `[[1, 4], [9, 9]]`; anything malformed throws. */
export function parseRanges(text) {
  if (text === '') return []
  return text.split(',').map((part) => {
    const match = /^(\d+)(?:-(\d+))?$/.exec(part)
    if (!match) throw new Error(`bad line range '${part}'`)
    const from = Number(match[1])
    const to = Number(match[2] ?? match[1])
    if (to < from) throw new Error(`bad line range '${part}'`)
    return [from, to]
  })
}

/** Every line of a range list, expanded (merging only). */
function expandRanges(text) {
  const out = []
  for (const [from, to] of parseRanges(text)) for (let n = from; n <= to; n++) out.push(n)
  return out
}

/** Whether a range list holds one of the lines. */
export function rangesHit(text, lines) {
  const ranges = parseRanges(text)
  return lines.some(line => ranges.some(([from, to]) => line >= from && line <= to))
}

/**
 * One worker's recording (#1241): spec -> file -> lines run inside a function (an entry with no lines = loaded only),
 * file -> load-time lines (one set for all specs), the specs with an unreadable page, and every repo file the loaded
 * chunks' maps name. `toPart` serialises it.
 */
export class CoverageRecorder {
  /** @param {{ commit: string, shard?: { current: number, total: number } | null }} meta */
  constructor(meta) {
    this.meta = meta
    /** @type {Map<string, Map<string, Set<number>>>} */
    this.specs = new Map()
    /** @type {Map<string, Set<number>>} */
    this.toplevel = new Map()
    this.partial = new Set()
    this.bundled = new Set()
  }

  /** @param {string} spec @param {Map<string, { run: Set<number>, load: Set<number> }>} lines */
  add(spec, lines) {
    let files = this.specs.get(spec)
    if (!files) this.specs.set(spec, files = new Map())
    for (const [path, { run, load }] of lines) {
      let into = files.get(path)
      if (!into) files.set(path, into = new Set())
      for (const line of run) into.add(line)
      let top = this.toplevel.get(path)
      if (!top) this.toplevel.set(path, top = new Set())
      for (const line of load) top.add(line)
    }
  }

  toPart() {
    /** @type {Record<string, Record<string, string>>} */
    const specs = {}
    for (const [spec, files] of [...this.specs].sort(([a], [b]) => a.localeCompare(b))) {
      specs[spec] = Object.fromEntries([...files].sort(([a], [b]) => a.localeCompare(b)).map(([path, set]) => [path, formatRanges(set)]))
    }
    const toplevel = Object.fromEntries([...this.toplevel].filter(([, set]) => set.size > 0).sort(([a], [b]) => a.localeCompare(b)).map(([path, set]) => [path, formatRanges(set)]))
    return { version: RECORD_VERSION, kind: 'part', commit: this.meta.commit, shard: this.meta.shard ?? null, specs, toplevel, partial: [...this.partial].sort(), bundled: [...this.bundled].sort() }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Merge: parts -> record

/**
 * Joins worker parts into the record. Refuses (throws, the caller writes nothing) a part of another shape or version,
 * parts of different commits, no parts, and, with `shards`, a missing or foreign shard.
 * @param {{ name: string, data: unknown }[]} parts
 * @param {{ shards?: number, runId?: string | null, now?: Date }} [options]
 */
export function mergeParts(parts, { shards, runId = null, now = new Date() } = {}) {
  if (parts.length === 0) throw new Error('no coverage parts')
  const commits = new Set()
  const seenShards = new Set()
  /** @type {Map<string, Map<string, Set<number>>>} file -> spec -> lines */
  const files = new Map()
  const specs = new Set()
  const partial = new Set()
  const bundled = new Set()
  /** @type {Map<string, Set<number>>} */
  const toplevel = new Map()
  for (const { name, data } of parts) {
    const part = /** @type {any} */ (data)
    if (!part || typeof part !== 'object' || part.kind !== 'part' || part.version !== RECORD_VERSION || typeof part.commit !== 'string' || !part.specs || typeof part.specs !== 'object') {
      throw new Error(`unreadable coverage part ${name} (expected version ${RECORD_VERSION})`)
    }
    commits.add(part.commit)
    if (shards) {
      const shard = part.shard
      if (!shard || shard.total !== shards || !Number.isInteger(shard.current) || shard.current < 1 || shard.current > shards) {
        throw new Error(`coverage part ${name} is not one of ${shards} shards (shard ${shard ? `${shard.current}/${shard.total}` : 'none'})`)
      }
      seenShards.add(shard.current)
    }
    for (const [spec, byFile] of Object.entries(part.specs)) {
      specs.add(spec)
      for (const [path, ranges] of Object.entries(/** @type {Record<string, string>} */ (byFile))) {
        let bySpec = files.get(path)
        if (!bySpec) files.set(path, bySpec = new Map())
        let lines = bySpec.get(spec)
        if (!lines) bySpec.set(spec, lines = new Set())
        for (const line of expandRanges(ranges)) lines.add(line)
      }
    }
    for (const [path, ranges] of Object.entries(/** @type {Record<string, string>} */ (part.toplevel ?? {}))) {
      let lines = toplevel.get(path)
      if (!lines) toplevel.set(path, lines = new Set())
      for (const line of expandRanges(ranges)) lines.add(line)
    }
    for (const spec of part.partial ?? []) partial.add(spec)
    for (const path of part.bundled ?? []) bundled.add(path)
  }
  if (commits.size > 1) throw new Error(`coverage parts of different commits: ${[...commits].join(', ')}`)
  if (shards) {
    const missing = Array.from({ length: shards }, (_, i) => i + 1).filter(n => !seenShards.has(n))
    if (missing.length > 0) throw new Error(`coverage parts missing for shard(s) ${missing.join(', ')} of ${shards}`)
  }
  for (const path of files.keys()) bundled.add(path)
  const sortedFiles = [...files].sort(([a], [b]) => a.localeCompare(b))
  return {
    version: RECORD_VERSION,
    commit: [...commits][0],
    runId,
    createdAt: now.toISOString(),
    specs: [...specs].sort(),
    partial: [...partial].sort(),
    bundled: [...bundled].sort(),
    files: Object.fromEntries(sortedFiles.map(([path, bySpec]) => [path, Object.fromEntries([...bySpec].sort(([a], [b]) => a.localeCompare(b)).map(([spec, lines]) => [spec, formatRanges(lines)]))])),
    toplevel: Object.fromEntries([...toplevel].filter(([, lines]) => lines.size > 0).sort(([a], [b]) => a.localeCompare(b)).map(([path, lines]) => [path, formatRanges(lines)])),
  }
}

/** Whether a parsed JSON value is a usable record (shape and version). */
export function isRecord(value) {
  const record = /** @type {any} */ (value)
  return !!record && typeof record === 'object' && record.version === RECORD_VERSION && typeof record.commit === 'string'
    && Array.isArray(record.specs) && Array.isArray(record.bundled) && !!record.files && typeof record.files === 'object'
}

/** Writes JSON through a temp file and a rename, so a reader never sees half a file. */
export function writeJsonAtomic(path, value) {
  mkdirSync(dirname(path), { recursive: true })
  const temp = `${path}.${process.pid}.tmp`
  writeFileSync(temp, `${JSON.stringify(value)}\n`)
  renameSync(temp, path)
}

/** Part files of the arguments: a `.json` file as given, a directory's `*.json` files. */
export function readParts(paths) {
  const files = []
  for (const path of paths) {
    if (statSync(path).isDirectory()) {
      for (const name of readdirSync(path).sort()) if (name.endsWith('.json')) files.push(join(path, name))
    } else {
      files.push(path)
    }
  }
  return files.map((file) => {
    let data
    try {
      data = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      throw new Error(`unreadable coverage part ${file}`)
    }
    return { name: file, data }
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// Gate: changed lines -> specs

/**
 * The base-side lines a unified diff (`-U0`) changes, per file: `lines` the changed or removed lines, `neighbours` the two
 * lines around a pure insertion (the code the new lines sit in); a deleted file is `deleted`. Renames are expected off
 * (`--no-renames`).
 * @param {string} diffText
 * @returns {Map<string, { lines: number[], neighbours: number[], deleted: boolean, added: boolean }>}
 */
export function changedLines(diffText) {
  const out = new Map()
  let current = null
  let oldPath = null
  // `---`/`+++` are headers only between `diff --git` and the first hunk; later a removed `-- x` line reads `--- x`
  let inHeader = false
  for (const line of (diffText ?? '').split('\n')) {
    if (line.startsWith('diff --git ')) {
      current = null
      oldPath = null
      inHeader = true
      continue
    }
    if (inHeader && line.startsWith('--- ')) {
      oldPath = line === '--- /dev/null' ? null : line.slice(4).replace(/^a\//, '')
      continue
    }
    if (inHeader && line.startsWith('+++ ')) {
      const newPath = line === '+++ /dev/null' ? null : line.slice(4).replace(/^b\//, '')
      const path = newPath ?? oldPath
      if (!path) continue
      current = { lines: [], neighbours: [], deleted: newPath === null, added: oldPath === null }
      out.set(path, current)
      continue
    }
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/.exec(line)
    if (hunk) inHeader = false
    if (hunk && current) {
      const start = Number(hunk[1])
      const count = hunk[2] === undefined ? 1 : Number(hunk[2])
      if (count === 0) {
        for (const n of [start, start + 1]) if (n > 0) current.neighbours.push(n)
      } else {
        for (let n = start; n < start + count; n++) current.lines.push(n)
      }
    }
  }
  return out
}

/**
 * Translates lines of the merge base back to the record's commit through the diff `<record commit>..<merge base>` of one
 * file (`-U0`): a line outside every hunk moves by the lines the hunks before it added or removed; a line inside a hunk
 * (rewritten since the record) stands for the record-side lines that hunk replaced, or for their two neighbours when the
 * hunk only inserted lines. A whole-file fallback would select every spec that loads the file's chunk: the bundle runs a
 * component's definition lines at load, so a file is "executed" by nearly every spec (PR replay of #1241).
 * @param {string} diffText the diff of one file, `-U0`
 * @returns {(line: number) => number[]}
 */
export function driftTranslator(diffText) {
  const hunks = []
  for (const line of (diffText ?? '').split('\n')) {
    const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line)
    if (!match) continue
    hunks.push({ oldStart: Number(match[1]), oldCount: match[2] === undefined ? 1 : Number(match[2]), newStart: Number(match[3]), newCount: match[4] === undefined ? 1 : Number(match[4]) })
  }
  return (line) => {
    let offset = 0
    for (const hunk of hunks) {
      if (hunk.newCount > 0 && line >= hunk.newStart && line < hunk.newStart + hunk.newCount) {
        if (hunk.oldCount === 0) return [hunk.oldStart, hunk.oldStart + 1].filter(n => n > 0)
        return Array.from({ length: hunk.oldCount }, (_, i) => hunk.oldStart + i)
      }
      const before = hunk.newCount > 0 ? hunk.newStart + hunk.newCount - 1 < line : hunk.newStart < line
      if (before) offset += hunk.oldCount - hunk.newCount
    }
    return [line + offset]
  }
}

/**
 * The record's specs for a PR's changed files (pure):
 * - a changed line, or a neighbour of inserted lines, that a spec ran inside a function selects that spec;
 * - a changed line of the file's top level (`toplevel`, run at load: a constant, a component's options) selects the specs
 *   that ran any function of the file, or every spec that loaded it when none did (a data-only module such as
 *   `app.config.ts`); a neighbour of inserted lines at the top level selects nothing by itself (the new code acts through
 *   its uses, which are changed lines of their own);
 * - a deleted file, and a file without a translation (`translatorFor` returns `null`: the record commit is unknown, or the
 *   file changed without a hunk), select every spec that loaded it (`fileLevel`);
 * - a file the record does not know (not in `bundled`) is `unrecorded`.
 * @param {{ bundled: string[], files: Record<string, Record<string, string>>, toplevel?: Record<string, string> }} record
 * @param {Map<string, { lines: number[], neighbours?: number[], deleted: boolean, added?: boolean }>} changes
 * @param {(file: string) => ((line: number) => number[]) | null} translatorFor
 * @returns {{ specs: string[], unrecorded: string[], fileLevel: string[] }}
 */
export function specsForChanges(record, changes, translatorFor) {
  const bundled = new Set(record.bundled)
  const specs = new Set()
  const unrecorded = []
  const fileLevel = []
  for (const [file, change] of changes) {
    if (!bundled.has(file) && !(file in record.files)) {
      unrecorded.push(file)
      continue
    }
    const bySpec = record.files[file] ?? {}
    const loaders = Object.keys(bySpec)
    const translate = change.deleted ? null : translatorFor(file)
    if (!translate) {
      fileLevel.push(file)
      for (const spec of loaders) specs.add(spec)
      continue
    }
    const changed = change.lines.flatMap(translate)
    const near = (change.neighbours ?? []).flatMap(translate)
    for (const [spec, ranges] of Object.entries(bySpec)) if (rangesHit(ranges, [...changed, ...near])) specs.add(spec)
    if (rangesHit(record.toplevel?.[file] ?? '', changed)) {
      const runners = loaders.filter(spec => bySpec[spec] !== '')
      for (const spec of runners.length > 0 ? runners : loaders) specs.add(spec)
    }
  }
  return { specs: [...specs].sort(), unrecorded: unrecorded.sort(), fileLevel: fileLevel.sort() }
}

/**
 * The gate's coverage lookup over git (#1241): changed lines from the merge base of `head` with `baseRef`, translated
 * to the record's commit. A record commit git does not have is fetched once; failing that, every file is file level.
 * @param {object} record
 * @param {string} baseRef
 * @param {string} head
 * @param {string} [root]
 * @returns {(files: string[]) => { specs: string[], unrecorded: string[], fileLevel: string[], failed: string[], note: string }}
 */
export function coverageSelector(record, baseRef, head, root = ROOT) {
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })
  let mergeBase
  for (const ref of [`origin/${baseRef}`, baseRef]) {
    try {
      mergeBase = git('merge-base', ref, head).trim()
      break
    } catch {
      // next candidate
    }
  }
  const hasCommit = (sha) => {
    try {
      git('cat-file', '-e', `${sha}^{commit}`)
      return true
    } catch {
      return false
    }
  }
  return (files) => {
    if (files.length === 0) return { specs: [], unrecorded: [], fileLevel: [], failed: [], note: '' }
    if (!mergeBase) return { specs: [], unrecorded: [], fileLevel: [], failed: [...files], note: 'coverage: no merge base' }
    let changes
    try {
      changes = changedLines(git('diff', '--no-color', '--no-renames', '-U0', mergeBase, head, '--', ...files))
    } catch {
      return { specs: [], unrecorded: [], fileLevel: [], failed: [...files], note: 'coverage: git diff failed' }
    }
    // a changed file without a hunk (mode or binary change) still counts as changed: file level
    for (const file of files) if (!changes.has(file)) changes.set(file, { lines: [], neighbours: [], deleted: false, added: false })
    let recordKnown = hasCommit(record.commit)
    if (!recordKnown) {
      try {
        execFileSync('git', ['-C', root, 'fetch', '--quiet', 'origin', record.commit], { stdio: 'ignore', timeout: 30_000 })
        recordKnown = hasCommit(record.commit)
      } catch {
        // stays unknown
      }
    }
    /** @type {Map<string, string>} file -> diff since the record */
    const drift = new Map()
    if (recordKnown) {
      try {
        const text = git('diff', '--no-color', '--no-renames', '-U0', record.commit, mergeBase, '--', ...files)
        let file = null
        let chunk = []
        let inHeader = false
        const flush = () => {
          if (file) drift.set(file, chunk.join('\n'))
        }
        for (const line of text.split('\n')) {
          if (line.startsWith('diff --git ')) {
            flush()
            file = null
            chunk = []
            inHeader = true
            continue
          }
          if (line.startsWith('@@')) inHeader = false
          // headers come before the first hunk of a file; a content line `--- x` after it is not one
          if (inHeader && (line.startsWith('+++ ') || line.startsWith('--- '))) {
            const path = line.slice(4).replace(/^[ab]\//, '')
            if (path !== '/dev/null') file = path
            continue
          }
          chunk.push(line)
        }
        flush()
      } catch {
        recordKnown = false
      }
    }
    const lineless = [...changes].filter(([, change]) => change.lines.length === 0 && change.neighbours.length === 0 && !change.deleted).map(([file]) => file)
    const result = specsForChanges(record, changes, file => (!recordKnown || lineless.includes(file) ? null : driftTranslator(drift.get(file) ?? '')))
    return { ...result, failed: [], note: recordKnown ? '' : 'coverage: record commit unknown, file level' }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Fetch and cache

/** `gh` runner: args -> stdout; throws on a non-zero exit. */
export function ghRunner(root = ROOT) {
  return args => execFileSync('gh', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 })
}

/** The repository's shared git directory (every worktree's cache is the same). */
export function commonDir(root = ROOT) {
  const dir = execFileSync('git', ['-C', root, 'rev-parse', '--git-common-dir'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  return isAbsolute(dir) ? dir : join(root, dir)
}

/** @param {string} path @returns {object | null} */
function readRecord(path) {
  try {
    const value = JSON.parse(readFileSync(path, 'utf8'))
    return isRecord(value) ? value : null
  } catch {
    return null
  }
}

/** Cached record files, newest run first (run ids grow). */
function cachedRecords(cacheDir) {
  let names
  try {
    names = readdirSync(cacheDir)
  } catch {
    return []
  }
  return names.filter(name => /^\d+\.json$/.test(name)).map(name => name.slice(0, -5)).sort((a, b) => Number(b) - Number(a))
}

/**
 * The record for a PR head (#1241). Order: `E2E_COVERAGE_RECORD` (`off`, or a record file) -> the head's pin -> the newest
 * `e2e-coverage` artifact of `main` (one `gh api` call at most every `FETCH_THROTTLE_MS`, downloaded once per run id)
 * -> the newest valid cached record. A head (40 hex) gets pinned to the record it got, so a later record never changes
 * its selection. Nothing here throws: every failure ends in the next source or in `record: null` with a `cause`.
 * @param {{ head?: string, cacheDir: string, gh?: (args: string[]) => string, env?: Record<string, string | undefined>, now?: number }} input
 * @returns {{ record: object | null, runId: string | null, cause: string }}
 */
export function resolveRecord({ head = '', cacheDir, gh = ghRunner(), env = {}, now = Date.now() }) {
  const forced = env.E2E_COVERAGE_RECORD
  if (forced === 'off') return { record: null, runId: null, cause: 'E2E_COVERAGE_RECORD=off' }
  if (forced) {
    const record = readRecord(forced)
    return record ? { record, runId: record.runId ?? null, cause: '' } : { record: null, runId: null, cause: `unreadable record ${forced}` }
  }
  const pinnable = /^[0-9a-f]{40}$/.test(head)
  const pinDir = join(cacheDir, 'pins')
  const pinPath = join(pinDir, head)
  const load = runId => readRecord(join(cacheDir, `${runId}.json`))
  const done = (record, runId, cause = '') => {
    if (record && pinnable) {
      try {
        mkdirSync(pinDir, { recursive: true })
        if (!existsSync(pinPath)) writeFileSync(pinPath, `${runId}\n`)
      } catch {
        // a pin is an optimisation
      }
    }
    prune(cacheDir, now)
    return { record, runId: record ? runId : null, cause: record ? '' : cause }
  }
  if (pinnable) {
    try {
      const runId = readFileSync(pinPath, 'utf8').trim()
      const record = load(runId)
      if (record) return done(record, runId)
      // the pinned record is gone or corrupt: the head gets a new pin below
      rmSync(pinPath, { force: true })
    } catch {
      // no pin
    }
  }
  const newestCached = (cause) => {
    for (const runId of cachedRecords(cacheDir)) {
      const record = load(runId)
      if (record) return done(record, runId)
    }
    return done(null, null, cause)
  }
  const stamp = join(cacheDir, 'last-check')
  try {
    if (now - statSync(stamp).mtimeMs < FETCH_THROTTLE_MS) return newestCached('no cached record (fetch throttled)')
  } catch {
    // never checked
  }
  let runId
  try {
    const listed = JSON.parse(gh(['api', `repos/{owner}/{repo}/actions/artifacts?name=${ARTIFACT_NAME}&per_page=20`]))
    const artifact = (listed.artifacts ?? [])
      .filter(item => item && item.name === ARTIFACT_NAME && !item.expired && item.workflow_run?.head_branch === 'main')
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0]
    if (!artifact) {
      touch(stamp, now)
      return newestCached('no e2e-coverage artifact on main')
    }
    runId = String(artifact.workflow_run.id)
  } catch (error) {
    return newestCached(`gh failed: ${firstLine(error)}`)
  }
  touch(stamp, now)
  const cached = load(runId)
  if (cached) return done(cached, runId)
  const temp = join(cacheDir, `download-${process.pid}-${runId}`)
  try {
    rmSync(temp, { recursive: true, force: true })
    mkdirSync(temp, { recursive: true })
    gh(['run', 'download', runId, '-n', ARTIFACT_NAME, '-D', temp])
    const record = readRecord(join(temp, RECORD_FILE))
    if (!record) return newestCached(`artifact of run ${runId} holds no valid record`)
    writeJsonAtomic(join(cacheDir, `${runId}.json`), { ...record, runId: record.runId ?? runId })
    return done(load(runId), runId)
  } catch (error) {
    return newestCached(`download of run ${runId} failed: ${firstLine(error)}`)
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}

function firstLine(error) {
  const text = String(error?.stderr || error?.message || error)
  return text.split('\n').find(line => line.trim())?.trim().slice(0, 160) ?? 'unknown error'
}

function touch(path, now) {
  try {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, '')
    utimesSync(path, now / 1000, now / 1000)
  } catch {
    // the throttle is an optimisation
  }
}

/** Drops pins older than `PIN_MAX_AGE_MS` and every cached record but the newest `KEEP_RECORDS` and the pinned ones. */
function prune(cacheDir, now) {
  const pinDir = join(cacheDir, 'pins')
  const pinned = new Set()
  try {
    for (const name of readdirSync(pinDir)) {
      const path = join(pinDir, name)
      try {
        if (now - statSync(path).mtimeMs > PIN_MAX_AGE_MS) rmSync(path, { force: true })
        else pinned.add(readFileSync(path, 'utf8').trim())
      } catch {
        // gone meanwhile
      }
    }
  } catch {
    // no pins
  }
  cachedRecords(cacheDir).slice(KEEP_RECORDS).filter(runId => !pinned.has(runId)).forEach(runId => rmSync(join(cacheDir, `${runId}.json`), { force: true }))
}

// ---------------------------------------------------------------------------------------------------------------------
// Compare: map rules vs. the record

/**
 * Evidence for pruning the map later (#1241): per `map` rule, the specs it names that the record has (they ran) but that
 * never executed a file of the rule's paths. Such a spec is selected by the map alone; it either over-selects or asserts
 * something that is absent (which coverage cannot see).
 * @param {{ specs: string[], files: Record<string, Record<string, string>> }} record
 * @param {{ map: { area?: string, paths: string[], specs: string[] }[] }} config
 */
export function compareMap(record, config) {
  const recorded = new Set(record.specs)
  const files = Object.keys(record.files)
  return config.map.map((rule, index) => {
    const ruleFiles = files.filter(file => rule.paths.some(glob => matchesGlob(file, glob)))
    const ran = new Set(ruleFiles.flatMap(file => Object.keys(record.files[file])))
    const gaps = rule.specs.filter(spec => recorded.has(spec) && !ran.has(spec))
    const extra = [...ran].filter(spec => !rule.specs.includes(spec)).sort()
    return { rule: index, area: rule.area ?? rule.paths.join(' '), files: ruleFiles.length, gaps, extra }
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// CLI

function option(args, name) {
  const at = args.indexOf(name)
  if (at === -1) return undefined
  const value = args[at + 1]
  args.splice(at, 2)
  return value
}

function main() {
  const [command, ...args] = process.argv.slice(2)
  if (command === 'merge') {
    const out = option(args, '-o')
    const shards = option(args, '--shards')
    const runId = option(args, '--run-id') ?? process.env.GITHUB_RUN_ID ?? null
    if (!out || args.length === 0) throw new Error('usage: merge [--shards <n>] [--run-id <id>] -o <record.json> <part or dir>...')
    const record = mergeParts(readParts(args), { shards: shards ? Number(shards) : undefined, runId })
    writeJsonAtomic(out, record)
    console.log(`${basename(out)}: ${record.specs.length} specs, ${Object.keys(record.files).length} files, commit ${record.commit.slice(0, 12)}`)
    return
  }
  if (command === 'fetch') {
    const cacheDir = join(commonDir(), 'e2e-coverage')
    const { record, runId, cause } = resolveRecord({ head: args[0] ?? '', cacheDir, env: process.env })
    console.log(JSON.stringify({ runId, commit: record?.commit ?? null, path: record && runId ? join(cacheDir, `${runId}.json`) : null, cause }))
    return
  }
  if (command === 'compare') {
    const path = args[0] ?? (() => {
      const cacheDir = join(commonDir(), 'e2e-coverage')
      const found = resolveRecord({ cacheDir, env: process.env })
      if (!found.record) throw new Error(`no record: ${found.cause}`)
      return join(cacheDir, `${found.runId}.json`)
    })()
    const record = readRecord(path)
    if (!record) throw new Error(`unreadable record ${path}`)
    const config = JSON.parse(readFileSync(join(ROOT, '.claude/hooks/e2e-gate.json'), 'utf8'))
    const rows = compareMap(record, config)
    const gaps = rows.filter(row => row.gaps.length > 0).sort((a, b) => b.gaps.length - a.gaps.length)
    console.log(`record ${record.runId ?? '?'} @ ${record.commit.slice(0, 12)}: ${record.specs.length} specs; ${gaps.length} of ${rows.length} map rules name specs the record never saw run their files (${gaps.reduce((n, row) => n + row.gaps.length, 0)} rule-spec pairs)`)
    for (const row of gaps) console.log(`- rule ${row.rule} (${row.files} files) ${row.area.slice(0, 90)}: ${row.gaps.join(' ')}`)
    return
  }
  if (command === 'select') {
    const [path, baseRef, head, ...files] = args
    const record = readRecord(path)
    if (!record) throw new Error(`unreadable record ${path}`)
    console.log(JSON.stringify(coverageSelector(record, baseRef, head)(files)))
    return
  }
  throw new Error('usage: node scripts/e2e-coverage.mjs merge|fetch|compare|select … (see the header)')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main()
  } catch (error) {
    console.error(`e2e-coverage: ${error instanceof Error ? error.message : error}`)
    process.exit(1)
  }
}
