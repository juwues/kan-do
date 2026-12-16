#!/usr/bin/env node
/**
 * Tier selection of the pre-merge E2E gate (#355, `.claude/hooks/e2e-before-merge.sh`).
 *
 * `selectE2e` is pure: given the PR's files and body it returns which specs the hook runs.
 * Rules in order: every file docs-only (docs, `.claude/**`, the Impeccable sidecar `.impeccable/design.json`, #494), a unit-test file below `tests/` (not `tests/e2e/`, not `tests/fixtures/notion/`, #902) or a file of the AI eval bench `ai/**` (not `ai/prompts/subtask-split.json`, which the app build compiles, #1113) -> `skip`; a forced `full` (env `E2E_GATE=full`, an unresolved or
 * truncated file list) -> `full`; every file style-only (#375: `.css`, a `.vue` whose changed lines all lie in
 * `<style>` blocks, docs, `tests/e2e/snapshots/**`) -> `style` = no E2E, or only the changed specs
 * when the PR also touches `tests/e2e/*.spec.ts`; otherwise `targeted` = the smoke set + the `map` specs of every
 * changed file + the specs that import a changed `tests/e2e/helpers/*.ts` file (directly or through another
 * helper) + every changed spec that still exists + the specs that name a changed label or `data-testid` (#525, see
 * `changedTextStrings`) + the names on an `E2E-specs:` line of the PR body. No glob and no label selects the whole
 * suite (#446): the risk areas are `map` rules.
 * `inert.paths` (#1316): files no spec drives (the native-mobile tooling scripts) count as skippable like docs, unit tests and the AI bench,
 * so a diff made only of them is `skip`; one other file in the diff keeps the selection below. The rules live in
 * `.claude/hooks/e2e-gate.json`. The style check of a `.vue` file reads the diff against the merge base. The gate's
 * own files (`.claude/hooks/e2e-*`, this script) are never docs-only: they run the smoke set plus their `map` rule,
 * and a PR that changes them merges with `E2E_GATE=full`. A changed file that no rule maps, and a changed helper
 * that no spec imports, is reported as `unmapped` (unit-test files and their helpers and fixtures are exempt).
 *
 * Doc-block-only `.vue` files (#1207): a component whose only change lies in its leading doc block (the first
 * `<!-- @component … -->` comment, `vueChangeKind` = `doc`) moves no pixel and no behaviour; only the manifest and the
 * `/ui` page render that text. Such a file never selects the component map rules, the design scan, the screenshots or
 * the geometry rules: it selects `docBlock.specs` of the rules, also in a PR that changes code elsewhere. A comment in
 * `<script>` or `<template>` is still code (accepted false negative, no JS parsing).
 *
 * Style-only PRs: a stylesheet or `<style>` change on a `visual.paths` path runs `visual.specs` (screenshots, #684); a
 * changed baseline (`tests/e2e/snapshots/<name>.spec.ts/*`) selects `<name>` in every tier; a style file that matches a
 * `map` rule flagged `style: true` adds that rule's specs (#971: card geometry, a CSS-only card-width change moves what
 * those specs measure); the style tier honours the `E2E-specs:` line. (The `fast` testing mode and its tier are gone, #962.)
 *
 * Coverage record (#1241, `scripts/e2e-coverage.mjs`): the CLI reads the spec-to-source record of `main`'s full CI run (pinned
 * per PR head) and the targeted and sprint tiers add every spec that executed a changed line of a code file (`coverage` input,
 * `unrecorded` and `coverage` in the decision). It only adds: the map, the smoke set and every rule above still select what they
 * did. No record (offline, no artifact, `E2E_COVERAGE_RECORD=off`): the selection is the map's and `reason` says why.
 *
 * Sprint tier (#955, widened by #1159, the user's decisions of 2026-12-01 and 2026-12-12, limited to `next`): a PR whose base is the
 * sprint integration branch (`INTEGRATION_BRANCH` of `scripts/sprint-base.mjs`) gets tier `sprint` = the targeted selection above
 * (smoke set + `map` rules + helper importers + label/testid matches + touched specs + the `E2E-specs:` line, measured against `next`)
 * without what the sprint defers: the specs of `design` (rendered scan, ARIA snapshots) and `visual` (screenshot
 * baselines) that a `map` rule or a label/testid match would add (#1264; not the `/ui` specs of `docBlock`, `ui-catalog` among them), and the doc-block specs (`docBlock`) a doc-only `.vue` would add (sprint.md "Light checks"; a
 * touched or named spec of them still runs). A style-only one (a doc-block-only `.vue` counts as style-only) runs only its touched and
 * named specs (else tier `style`). Docs-only `skip`, `E2E_GATE=full` and an unresolved list come first as for any PR. The hardening
 * PR `next` -> `main` has base `main` and gets the tiers above. Every other base: unchanged.
 *
 * CLI (the hook calls it from the worktree that has the PR head, so the PR's own config is used):
 *   `gh pr view --json files,body,baseRefName,headRefOid | node scripts/e2e-gate.mjs`  -> decision as JSON
 *   `node scripts/e2e-gate.mjs summary <log>`                                    -> `{ failed, flaky }` of a run log
 *   `<decision> | node scripts/e2e-gate.mjs run-args <progress> [<reporter>]`     -> `{ done, rest, args, workers }` of a run that
 *     resumes after an earlier run of the same head and spec list (#830, `resumeArgs`), with the worker flag decided for the
 *     load at run start (#1283); the hook calls it from its own checkout after the lock wait
 */
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { cpus, loadavg } from 'node:os'
import { dirname, join, matchesGlob, posix } from 'node:path'
import { fileURLToPath } from 'node:url'

import { commonDir, coverageSelector, resolveRecord } from './e2e-coverage.mjs'
import { e2eArgs, FULL_KEY, parseSummary, stampKey, workerArgs } from './release/e2e.mjs'
import { INTEGRATION_BRANCH } from './sprint-base.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SPEC_SUFFIX = '.spec.ts'
const SPEC_DIR = 'tests/e2e/'
/** A throwaway spec (`.claude/rules/e2e.md`): gitignored, never in a PR, so the checkout guards never read it (#1243). */
const TMP_SPEC = /^tmp-.*\.spec\.ts$/
const HELPER_DIR = 'tests/e2e/helpers/'
/**
 * Docs-only paths, like CI's `paths-ignore`: `docs/**`, `**\/*.md`, `.claude/**`; plus the Impeccable design-system
 * sidecar (#494), which mirrors DESIGN.md and which neither the app nor an E2E spec reads.
 */
const DOCS_ONLY = /^(docs\/|\.claude\/|\.impeccable\/design\.json$)|\.md$/
/** The gate's own rules, hook and scripts (#446; the coverage lookup, #1241): they decide what every later PR runs, so they are never docs-only. */
const GATE_FILES = /^(\.claude\/hooks\/e2e-[^/]+|scripts\/e2e-(gate|coverage)\.mjs)$/
/** Files below `docs/` the app reads at runtime (#486): the term registry feeds the live copy editor and its E2E spec, so they are never docs-only. */
const RUNTIME_DOCS = /^docs\/copy\/terms[^/]*\.json$/
/** @param {string} file */
const isDocsOnly = file => DOCS_ONLY.test(file) && !GATE_FILES.test(file) && !RUNTIME_DOCS.test(file)
/** Files below `tests/` the E2E suite never reads: unit tests, their helpers and fixtures. `tests/e2e/` and the Notion stub fixtures are E2E inputs. */
const UNIT_ONLY = /^tests\/(?!e2e\/|fixtures\/notion\/)/
/**
 * The AI eval bench (#1105, #1113): Python, never part of the app build, no E2E spec drives it. The one exception is
 * `ai/prompts/subtask-split.json`, which `src-tauri/build.rs` compiles into the app (#1104): a prompt change is an app change.
 */
const AI_BENCH = /^ai\/(?!prompts\/subtask-split\.json$)/
/** The skip tier's file test (#902, #1113): docs, unit-test files and the AI bench change nothing a spec drives. `isDocsOnly` itself stays docs-only for the style tier and the spec selection. */
const isSkippable = file => isDocsOnly(file) || UNIT_ONLY.test(file) || AI_BENCH.test(file)
/** Style-only paths (#375): stylesheets and the visual-regression baselines; docs count too (`DOCS_ONLY`). */
const STYLE_ONLY = /\.css$|^tests\/e2e\/snapshots\//
/** A visual baseline names the spec that records it by folder: `tests/e2e/snapshots/<name>.spec.ts/<file>` (#684). */
const SNAPSHOT_SPEC = /^tests\/e2e\/snapshots\/([^/]+)\.spec\.ts\//
/** @param {string} file @returns {string | null} basename of the spec that owns a changed baseline file, else `null` */
export const snapshotSpec = file => SNAPSHOT_SPEC.exec(file)?.[1] ?? null
/** `gh pr view --json files` returns at most 100 files; a full page may be a truncated list unless the input says `filesComplete: true`. */
const GH_FILE_LIMIT = 100

/** @param {string} file @param {string[]} globs */
const matchesAny = (file, globs) => globs.some(glob => matchesGlob(file, glob))

/** Basename of a spec file below `tests/e2e/` (no subdirectories), else `null`. */
function specName(file) {
  if (!file.startsWith(SPEC_DIR) || !file.endsWith(SPEC_SUFFIX)) return null
  const name = file.slice(SPEC_DIR.length, -SPEC_SUFFIX.length)
  return name && !name.includes('/') ? name : null
}

/** Relative import specifiers (`from './x'`, `import './x'`) of a TypeScript source. */
function relativeImports(text) {
  return [...text.matchAll(/(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g)].map(match => match[1])
}

/**
 * Specs that import one of the changed helpers, directly or through another helper (`seed.ts` imports
 * `constants.ts`, so a `constants.ts` change reaches every spec that imports `seed.ts`). Derived from the import
 * statements at gate time, never from a hand list (#446).
 * @param {string[]} changedHelpers repo-relative paths below `tests/e2e/helpers/`
 * @param {Record<string, string>} sources repo-relative path -> text of every `tests/e2e/*.spec.ts` and `tests/e2e/helpers/*.ts`
 * @returns {string[]} spec basenames, sorted
 */
export function specsImportingHelpers(changedHelpers, sources) {
  const resolveImport = (from, spec) => {
    const base = posix.normalize(posix.join(posix.dirname(from), spec))
    return [base, `${base}.ts`, `${base}/index.ts`].find(path => path in sources)
  }
  /** @type {Map<string, Set<string>>} module -> modules that import it */
  const importedBy = new Map()
  for (const [path, text] of Object.entries(sources)) {
    for (const spec of relativeImports(text)) {
      const target = resolveImport(path, spec)
      if (target) importedBy.set(target, (importedBy.get(target) ?? new Set()).add(path))
    }
  }
  const seen = new Set(changedHelpers.filter(path => path in sources))
  const queue = [...seen]
  while (queue.length > 0) {
    for (const importer of importedBy.get(queue.pop()) ?? []) {
      if (!seen.has(importer)) {
        seen.add(importer)
        queue.push(importer)
      }
    }
  }
  return [...seen].map(specName).filter(Boolean).sort()
}

/**
 * Names on `E2E-specs: a b c` lines of a PR body (spaces or commas), basenames without `.spec.ts`. A line that
 * starts with the literal `none` names no spec; the rest of it is a comment.
 */
export function bodySpecNames(body) {
  const names = []
  for (const match of (body ?? '').matchAll(/^[ \t]*E2E-specs:[ \t]*(.*)$/gim)) {
    const tokens = match[1].split(/[\s,]+/)
    if (tokens[0]?.toLowerCase() === 'none') continue
    for (const raw of tokens) {
      const name = raw.replace(/^`|`$/g, '').replace(/^tests\/e2e\//, '').replace(/\.spec\.ts$/, '')
      if (name) names.push(name)
    }
  }
  return names
}

/** Locale files whose changed values name the elements a spec addresses by label (#525). */
const LOCALE_FILE = /^i18n\/locales\/[a-z]+\.json$/
/** Source files whose changed `data-testid` values name the elements a spec addresses by testid (#525). */
const TESTID_SOURCE = /\.(vue|ts|js|mjs)$/
const MIN_LABEL_LENGTH = 3
const MIN_TESTID_LENGTH = 4

/** Nested locale JSON -> `dotted.key -> string value` (non-string leaves are ignored). */
function flattenLocale(node, prefix = '', out = {}) {
  for (const [key, value] of Object.entries(node ?? {})) {
    if (typeof value === 'string') out[`${prefix}${key}`] = value
    else if (value && typeof value === 'object') flattenLocale(value, `${prefix}${key}.`, out)
  }
  return out
}

/** The text a spec can see of a message: split on `{placeholders}` and `|` (plural), short fragments dropped. */
const labelFragments = value => value.split(/\{[^}]*\}|\|/).map(part => part.trim()).filter(part => part.length >= MIN_LABEL_LENGTH)

/**
 * Strings a spec may assert that changed between two versions of one locale file (#525). A changed or removed key
 * contributes its old value. An added or removed key also contributes the values of its sibling keys (same parent
 * object): a spec that counts or orders a list breaks when the list grows although it never names the new value.
 * @param {object} before parsed locale JSON of the merge base (`{}` for an absent file)
 * @param {object} after parsed locale JSON of the head
 * @returns {string[]}
 */
export function localeStrings(before, after) {
  const a = flattenLocale(before)
  const b = flattenLocale(after)
  const strings = new Set()
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (a[key] === b[key]) continue
    if (a[key] !== undefined) labelFragments(a[key]).forEach(part => strings.add(part))
    if (a[key] !== undefined && b[key] !== undefined) continue
    const parent = key.slice(0, key.lastIndexOf('.') + 1)
    for (const [other, value] of Object.entries(b)) {
      if (other !== key && other.startsWith(parent) && !other.slice(parent.length).includes('.')) labelFragments(value).forEach(part => strings.add(part))
    }
  }
  return [...strings].sort()
}

/**
 * `data-testid` values on the added and removed lines of a unified diff (#525). A dynamic id (template literal or
 * concatenation) contributes its static prefix; prefixes shorter than 4 characters are dropped. A bound attribute
 * (`:data-testid="…"`) contributes every string and template literal of its expression, a compared literal
 * (`state === 'rejected'`) included: over-selecting is the safe side. Line-based: an expression split over several
 * lines, and the `{ 'data-testid': cond ? 'a' : 'b' }` form of a script, are not read.
 * @param {string} diffText
 * @returns {string[]}
 */
export function testIdStrings(diffText) {
  const ids = new Set()
  for (const line of (diffText ?? '').split('\n')) {
    if (!/^[+-]/.test(line) || /^(\+\+\+|---)/.test(line)) continue
    for (const match of line.matchAll(/(:|v-bind:)?data-testid['"]?\s*[=:]\s*(["'`])(.*?)\2/g)) {
      // a bound attribute (`:data-testid="…"`) holds an expression: its string and template literals are the ids
      // (`state === 'a-id' ? 'b-id' : 'c-id'`), a bare identifier is none
      const literals = match[1]
        ? [...match[3].matchAll(/'([^']*)'|"([^"]*)"|`([^`]*)`/g)].map(part => (part[1] ?? part[2] ?? part[3] ?? '').split('${')[0])
        : [/^[`'"]?([^`'"$]*)/.exec(match[3])?.[1] ?? '']
      for (const prefix of literals) if (prefix.length >= MIN_TESTID_LENGTH) ids.add(prefix)
    }
  }
  return [...ids].sort()
}

/**
 * Specs whose own text, or the text of a helper they import (directly or transitively), contains one of the
 * strings (#525; case-sensitive substring). Reuses the import graph of `specsImportingHelpers`.
 * @param {string[]} strings
 * @param {Record<string, string>} sources see `specsImportingHelpers`
 * @returns {string[]} spec basenames, sorted
 */
export function specsMentioning(strings, sources) {
  if (strings.length === 0) return []
  const matching = Object.entries(sources).filter(([, text]) => strings.some(string => text.includes(string))).map(([path]) => path)
  return specsImportingHelpers(matching, sources)
}

/** A `<style>` or `<script>` tag (open or close) that does not start its line (after other text on it). */
const INLINE_BLOCK_TAG = /\S.*<\/?(?:style|script)\b/i

/**
 * The lines of a Vue SFC outside its `<style>` blocks. Everything else counts as code, comments included: a
 * comment-only edit in `<script>` or `<template>` is not style-only (an accepted false negative, more robust
 * than parsing JS). Returns `null` when the file cannot be tracked line by line (#380): a `<style>`/`<script>`
 * tag that does not start its line, text after the `<style>` open tag or after a closing `</style>`, an
 * unterminated `<style>` block.
 * @param {string} text
 * @returns {string[] | null}
 */
export function vueCodeLines(text) {
  const code = []
  let inStyle = false
  for (const line of text.split('\n')) {
    if (inStyle) {
      const end = line.search(/<\/style\s*>/i)
      if (end === -1) continue
      if (line.slice(end).replace(/^<\/style\s*>/i, '').trim()) return null
      inStyle = false
      continue
    }
    if (/^\s*<style\b/i.test(line)) {
      const end = line.search(/<\/style\s*>/i)
      if (end === -1) {
        if (line.slice(line.indexOf('>') + 1).trim() || !line.includes('>')) return null
        inStyle = true
      } else if (line.slice(end).replace(/^<\/style\s*>/i, '').trim()) return null
      continue
    }
    if (INLINE_BLOCK_TAG.test(line)) return null
    code.push(line)
  }
  return inStyle ? null : code
}

/** Whether going from `before` to `after` of a `.vue` file changes only `<style>` blocks. */
export function isStyleOnlyVue(before, after) {
  const a = vueCodeLines(before)
  const b = vueCodeLines(after)
  if (!a || !b) return false
  return a.length === b.length && a.every((line, i) => line === b[i])
}

/**
 * End of the file's leading doc block (#1207): the first comment of the file (`<!-- @component … -->`,
 * after blank lines), from the line that starts `<!--` to the first line holding `-->`. `0` when there is none, when
 * it is not terminated, or when text follows the closing `-->` or precedes the opening `<!--` on those lines: such a
 * block cannot be told from markup line by line, so it counts as code.
 * @param {string[]} lines
 * @returns {number} the index of the first line after the block and the blank lines that follow it, so `lines.slice(0, n)` is the block and `lines.slice(n)` the rest (0 = no block)
 */
function docBlockEnd(lines) {
  let start = 0
  while (start < lines.length && lines[start].trim() === '') start++
  if (start >= lines.length || !/^<!--/.test(lines[start])) return 0
  for (let end = start; end < lines.length; end++) {
    const close = lines[end].indexOf('-->')
    if (close === -1) continue
    if (lines[end].slice(close + 3).trim() !== '') return 0
    let after = end + 1
    while (after < lines.length && lines[after].trim() === '') after++
    return after
  }
  return 0
}

/** Whether the leading doc block (`docBlockEnd`) differs between two versions of a `.vue` file (#1207). */
export function docBlockChanged(before, after) {
  const a = before.split('\n')
  const b = after.split('\n')
  const headA = a.slice(0, docBlockEnd(a))
  const headB = b.slice(0, docBlockEnd(b))
  return headA.length !== headB.length || headA.some((line, i) => line !== headB[i])
}

/**
 * What a change of a `.vue` file touches (#1207). `doc`: only the leading doc block differs (the text the manifest
 * and `/ui` render, no pixel and no behaviour); `style`: only `<style>` blocks differ, the doc block alongside
 * or not, and identical files; `code`: anything else, and every file whose lines cannot be tracked (`vueCodeLines`).
 * @param {string} before
 * @param {string} after
 * @returns {'doc' | 'style' | 'code'}
 */
export function vueChangeKind(before, after) {
  if (before === after) return 'style'
  const a = vueCodeLines(before)
  const b = vueCodeLines(after)
  if (!a || !b) return 'code'
  const rest = lines => lines.slice(docBlockEnd(lines))
  const aRest = rest(a)
  const bRest = rest(b)
  if (aRest.length !== bRest.length || aRest.some((line, i) => line !== bRest[i])) return 'code'
  // the same code outside the doc block: a different `<style>` content wins over a doc change
  const rawA = before.split('\n')
  const rawB = after.split('\n')
  const styleA = rawA.slice(docBlockEnd(rawA))
  const styleB = rawB.slice(docBlockEnd(rawB))
  const styleSame = styleA.length === styleB.length && styleA.every((line, i) => line === styleB[i])
  return styleSame ? 'doc' : 'style'
}

/**
 * @param {{
 *   files: string[] | null | undefined,
 *   body?: string,
 *   config: { smoke: string[], inert?: { area: string, paths: string[] }, docBlock?: { specs: string[] }, map: { paths: string[], specs: string[], risk?: boolean, style?: boolean }[], design?: { paths: string[], specs: string[] }, visual?: { paths: string[], specs: string[] }, linux?: { specs: string[] } },
 *   existingSpecs: string[],
 *   filesComplete?: boolean,
 *   env?: Record<string, string | undefined>,
 *   base?: string,
 *   specsImportingHelper?: (helpers: string[]) => string[],
 *   changedStrings?: (files: string[]) => { strings: string[], failed: string[] },
 *   specsMentioning?: (strings: string[]) => string[],
 *   isStyleOnlyVueFile?: (file: string) => { styleOnly: boolean, docOnly?: boolean, docChanged?: boolean, failed: boolean },
 *   coverage?: { specsFor: (files: string[]) => { specs: string[], unrecorded: string[], fileLevel?: string[], failed?: string[], note?: string }, runId: string | null, commit: string } | { missing: string },
 * }} input `files` null/empty = the list could not be resolved, `filesComplete` = the caller paged it fully (100+ files are no truncation guess then); `isStyleOnlyVueFile` judges a changed `.vue`
 *   file from the diff against the merge base (default: never style-only; `docOnly` = only its leading doc block changed, `docChanged` = that block changed next to a style change, #1207); a file whose judgement `failed`
 *   (git could not read a side, #380) is named in the `reason` of a non-style decision; `changedStrings` reads the
 *   labels and test ids the diff changed (#525, default none) and `specsMentioning` finds the specs that name one
 *   `base` is the PR's base branch (`baseRefName`, default `main`); the integration branch selects the sprint tier (#955);
 *   `coverage` is the spec-to-source record (#1241, `scripts/e2e-coverage.mjs`): `specsFor` returns the specs that executed a
 *   changed line, added to the targeted and sprint selections (never replacing anything); `{ missing }` names why there is
 *   none (noted in `reason`); absent = not configured (no note)
 *   The decision's `linux` (#1242) is the part of `specs` on `config.linux.specs`: the hook runs them again in Linux Chromium
 *   (`scripts/e2e-linux.mjs`) after the macOS run passed; every list spec for `full`, none for `skip` or a style tier without specs
 * @returns {{ tier: 'skip' | 'style' | 'full' | 'targeted' | 'sprint', reason: string, specs: string[], unmapped: string[], unknown: string[], byText: string[], unrecorded: string[], coverage: { runId: string | null, commit: string, specs: number } | null, linux: string[], key: string }}
 */
export function selectE2e({ files, filesComplete = false, body = '', config, existingSpecs, env = {}, base = 'main', isStyleOnlyVueFile = () => ({ styleOnly: false, failed: false }), specsImportingHelper = () => [], changedStrings = () => ({ strings: [], failed: [] }), specsMentioning: findByText = () => [], coverage }) {
  const exists = new Set(existingSpecs)
  /** @type {string[]} changed `.vue` files whose judgement failed */
  const failed = []
  const result = (tier, reason, specs = [], unmapped = [], unknown = [], byText = [], textFailed = [], covered = null) => {
    const notes = tier === 'style' ? [] : [
      ...(failed.length > 0 ? [`style judge failed: ${failed.join(', ')}`] : []),
      ...(textFailed.length > 0 ? [`text judge failed: ${textFailed.join(', ')}`] : []),
      ...(covered?.notes ?? []),
    ]
    return {
      tier,
      reason: [reason, ...notes].join('; '),
      specs, unmapped, unknown, byText,
      unrecorded: covered?.unrecorded ?? [],
      coverage: covered?.summary ?? null,
      linux: (config.linux?.specs ?? []).filter(name => specs.includes(name)).sort(),
      key: tier === 'full' ? FULL_KEY : stampKey(specs),
    }
  }

  /** The rendered design scan (`config.design`) for a PR that touches a UI path. */
  const designSpecs = (list) => config.design && list.some(file => matchesAny(file, config.design.paths)) ? config.design.specs : []
  /** The specs of the `map` rules flagged `style: true` (#971: card geometry) that a style file matches. */
  const styleRuleSpecs = list => config.map.filter(rule => rule.style && list.some(file => matchesAny(file, rule.paths))).flatMap(rule => rule.specs)
  /** The screenshot specs (`config.visual`, #684) for style files on a UI path. */
  const visualSpecs = (list) => config.visual && list.some(file => matchesAny(file, config.visual.paths)) ? config.visual.specs : []
  const resolved = Array.isArray(files) && files.length > 0
  const full = (reason) => result('full', reason, [...exists].sort())
  // A truncated list is never judged docs-only; the env switch beats the docs-only skip.
  // A list the caller marks complete (REST pagination in the hook, `git diff` in CI) is never truncated, however long (#1128 selected full for 257 files).
  const truncated = resolved && !filesComplete && files.length >= GH_FILE_LIMIT
  if (resolved && !truncated && env.E2E_GATE !== 'full') {
    // `inert` (#1316): native-mobile tooling scripts no spec reaches count as skippable too; the reason names the area only when one is in the diff.
    const inert = config.inert?.paths ?? []
    if (files.every(file => isSkippable(file) || matchesAny(file, inert))) return result('skip', files.every(isSkippable) ? 'docs-only' : `inert: ${config.inert?.area?.split(':')[0] ?? 'no E2E-driven files'}`)
  }

  if (env.E2E_GATE === 'full') return full('E2E_GATE=full')
  if (!resolved) return full('file list unresolved')
  if (truncated) return full(`${files.length} files, list may be truncated`)

  // Style-only (#375): a changed spec still runs, a PR that edits one tests it.
  const rest = files.filter(file => specName(file) === null)
  const isStyleVue = (file) => {
    const verdict = judge(file)
    if (verdict.failed && !failed.includes(file)) failed.push(file)
    return verdict.styleOnly
  }
  // A `.vue` file whose only change is its leading doc block (#1207): no pixel, no behaviour, only the text the manifest and `/ui` render.
  const docFiles = new Set()
  const docTouched = []
  const verdicts = new Map()
  const judge = (file) => {
    if (!verdicts.has(file)) verdicts.set(file, isStyleOnlyVueFile(file))
    return verdicts.get(file)
  }
  if (config.docBlock) {
    for (const file of files) {
      if (!file.endsWith('.vue')) continue
      const verdict = judge(file)
      if (verdict.failed && !failed.includes(file)) failed.push(file)
      if (verdict.docOnly === true) docFiles.add(file)
      // the doc text changed next to a style change: the file stays a style file, its doc specs still run
      if (verdict.docOnly === true || (verdict.styleOnly && verdict.docChanged === true)) docTouched.push(file)
    }
  }
  const docSpecs = docTouched.length > 0 ? config.docBlock.specs : []
  const isDocFile = file => docFiles.has(file)
  const isStyleFile = file => STYLE_ONLY.test(file) || (file.endsWith('.vue') && !isDocFile(file) && isStyleVue(file))
  /**
   * The targeted selection of a PR with code in it: the given base specs + the `map` rules of every changed file + the specs importing a
   * changed helper + the touched specs and the baseline owners + the specs naming a changed label or test id (#525) + the `E2E-specs:` line.
   * The targeted tier and the sprint tier (#1159) share it; they differ in the base specs and in `deferred`, specs that neither a `map` rule nor
   * the label/testid match (#1264) may add (a touched, named or helper-importing spec stays).
   */
  const collectMapped = (baseSpecs, deferred = new Set()) => {
    const specs = new Set(baseSpecs)
    const unmapped = []
    for (const file of files) {
      if (isDocsOnly(file) || isDocFile(file)) continue
      const touched = specName(file)
      if (touched) {
        specs.add(touched)
        continue
      }
      if (file.startsWith(HELPER_DIR) && file.endsWith('.ts')) {
        // a helper is covered by the specs that import it; one that nothing imports selects nothing (#446)
        const importers = specsImportingHelper([file])
        for (const name of importers) specs.add(name)
        if (importers.length === 0) unmapped.push(file)
        continue
      }
      // a changed baseline selects the spec that records it, whatever the rules say (#684)
      const owner = snapshotSpec(file)
      if (owner) specs.add(owner)
      const mapped = config.map.filter(rule => matchesAny(file, rule.paths))
      for (const rule of mapped) for (const name of rule.specs) if (!deferred.has(name)) specs.add(name)
      // unit tests, their helpers and fixtures, and the AI bench have no E2E spec to pick
      if (mapped.length === 0 && !UNIT_ONLY.test(file) && !AI_BENCH.test(file)) unmapped.push(file)
    }
    // A spec that asserts a changed label or test id is affected whatever file the change sits in (#525).
    const text = changedStrings(files)
    // a spec the tier defers (the sprint's `design` and `visual` specs, #1264) is not brought back by the text match
    const byText = [...new Set(findByText(text.strings))].filter(name => exists.has(name) && !deferred.has(name)).sort()
    for (const name of byText) specs.add(name)
    const named = bodySpecNames(body)
    const unknown = [...new Set(named.filter(name => !exists.has(name)))]
    for (const name of named) specs.add(name)
    // The spec-to-source record (#1241): every spec that executed a changed line joins; nothing above is dropped.
    const covered = coverageFor(files.filter(file => !isDocsOnly(file) && !isDocFile(file) && specName(file) === null && !file.startsWith('tests/')), deferred, specs)
    for (const name of covered.added) specs.add(name)
    // A deleted spec (touched but gone) or a stale map entry is dropped, never run.
    return { selected: [...specs].filter(name => exists.has(name)).sort(), unmapped, unknown, byText, textFailed: text.failed, covered }
  }
  /**
   * The record's specs for the code files of the selection (#1241): `added` = existing, not deferred specs that the
   * selection so far (`have`) lacks; `summary` goes into the decision, `notes` into its reason.
   */
  function coverageFor(codeFiles, deferred, have) {
    if (!coverage) return { added: [], unrecorded: [], summary: null, notes: [] }
    if ('missing' in coverage) return { added: [], unrecorded: [], summary: null, notes: [`no coverage record (${coverage.missing})`] }
    let found
    try {
      found = coverage.specsFor(codeFiles)
    } catch (error) {
      // a malformed record must never stop the gate: select as without one and say so
      return { added: [], unrecorded: [], summary: null, notes: [`coverage failed: ${error instanceof Error ? error.message : error}`] }
    }
    const added = found.specs.filter(name => exists.has(name) && !deferred.has(name) && !have.has(name)).sort()
    const notes = [
      ...(found.note ? [found.note] : []),
      ...((found.failed ?? []).length > 0 ? [`coverage judge failed: ${found.failed.join(', ')}`] : []),
    ]
    return { added, unrecorded: found.unrecorded, summary: { runId: coverage.runId, commit: coverage.commit, specs: added.length }, notes }
  }

  // Sprint tier (#955, #1159): a PR into the integration branch gets the targeted selection against that branch, without the
  // checks the sprint defers (the rendered design scan, the screenshot baselines, the doc-block specs; sprint.md "Light checks").
  // A style-only one runs only its touched and named specs (else tier `style`).
  if (base === INTEGRATION_BRANCH) {
    const styleOnly = rest.every(file => isDocsOnly(file) || isStyleFile(file) || isDocFile(file))
    if (!styleOnly) {
      // the specs the sprint defers (D2 of #1159): the rendered scan and ARIA snapshots (`design`) and the screenshots (`visual`), also when a map rule names them;
      // the specs that render `/ui` (`docBlock.specs`, incl. `ui-catalog`) are behaviour specs of the catalog page and its manifest, a map rule keeps them
      const sprint = collectMapped(config.smoke, new Set([...(config.design?.specs ?? []), ...(config.visual?.specs ?? [])].filter(name => !(config.docBlock?.specs ?? []).includes(name))))
      return result('sprint', `sprint (base ${INTEGRATION_BRANCH}): smoke + mapped + touched specs${sprint.byText.length > 0 ? ' + label/testid match' : ''}${sprint.covered.added.length > 0 ? ' + coverage' : ''}`, sprint.selected, sprint.unmapped, sprint.unknown, sprint.byText, sprint.textFailed, sprint.covered)
    }
    const named = bodySpecNames(body)
    const unknown = [...new Set(named.filter(name => !exists.has(name)))]
    // a changed baseline still selects the spec that records it, as in every tier (#684)
    const touched = [...files.map(specName), ...files.map(snapshotSpec)].filter(Boolean)
    const picked = [...new Set([...touched, ...named])].filter(name => exists.has(name)).sort()
    if (picked.length === 0) return result('style', 'sprint, style-only: css, <style> blocks, comments, docs, snapshots', [], [], unknown)
    return result('sprint', `sprint (base ${INTEGRATION_BRANCH}): style-only, touched specs + E2E-specs line`, picked, [], unknown)
  }
  if (rest.some(file => !isDocsOnly(file)) && rest.every(file => isDocsOnly(file) || isStyleFile(file) || isDocFile(file))) {
    const changedSpecs = [...new Set(files.map(specName).filter(name => name && exists.has(name)))]
    // A style change is exactly what the rendered design scan judges, so it runs even when nothing else does.
    const design = designSpecs(files.filter(file => !isDocFile(file)))
    const styleFiles = files.filter(file => isStyleFile(file) && !SNAPSHOT_SPEC.test(file))
    // A style change on a UI path moves pixels, and a changed baseline must still match its spec (#684: #676 merged with stale baselines).
    const visual = visualSpecs(styleFiles)
    // A style change that moves what a `style: true` rule's specs measure (#971: the card width moved the gap and chip geometry).
    const geometry = styleRuleSpecs(styleFiles)
    const baselines = files.map(snapshotSpec).filter(Boolean)
    const named = bodySpecNames(body)
    const unknown = [...new Set(named.filter(name => !exists.has(name)))]
    const picked = [...new Set([...changedSpecs, ...design, ...visual, ...geometry, ...docSpecs, ...baselines, ...named])].filter(name => exists.has(name)).sort()
    if (picked.length === 0) return result('style', 'style-only: css, <style> blocks, comments, docs, snapshots', [], [], unknown)
    const parts = [
      design.length > 0 ? 'design scan' : '',
      visual.length > 0 ? 'visual baselines' : '',
      geometry.length > 0 ? 'style rules' : '',
      docSpecs.length > 0 ? 'doc block' : '',
      baselines.length > 0 ? 'baseline specs' : '',
      named.length > 0 ? 'E2E-specs line' : '',
    ].filter(Boolean)
    return result('targeted', `style-only + ${parts.length > 0 ? parts.join(' + ') : 'touched specs'}`, picked, [], unknown)
  }
  const mapped = collectMapped([...config.smoke, ...designSpecs(files.filter(file => !isDocFile(file))), ...docSpecs])
  const { selected, unmapped, unknown, byText, covered } = mapped
  const reason = `smoke + mapped + touched specs${byText.length > 0 ? ' + label/testid match' : ''}${covered.added.length > 0 ? ' + coverage' : ''}`
  return result('targeted', reason, selected, unmapped, unknown, byText, mapped.textFailed, covered)
}

/** Basenames of `tests/e2e/*.spec.ts` in a checkout, throwaway `tmp-*.spec.ts` left out (#1243). */
export function listSpecs(root = ROOT) {
  return readdirSync(join(root, SPEC_DIR))
    .filter(name => name.endsWith(SPEC_SUFFIX) && !TMP_SPEC.test(name))
    .map(name => name.slice(0, -SPEC_SUFFIX.length))
    .sort()
}

/**
 * Text of every `tests/e2e/*.spec.ts` and every `.ts` below `tests/e2e/helpers/` (subdirectories included) in a
 * checkout, keyed by repo-relative path, throwaway `tmp-*.spec.ts` left out (#1243). A missing directory reads as empty,
 * so a docs-only PR never fails here.
 */
export function readE2eSources(root = ROOT) {
  /** @type {Record<string, string>} */
  const sources = {}
  const walk = (dir, recursive) => {
    let entries
    try {
      entries = readdirSync(join(root, dir), { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (recursive) walk(`${dir}${entry.name}/`, recursive)
      } else if (entry.name.endsWith('.ts') && !(dir === SPEC_DIR && TMP_SPEC.test(entry.name))) {
        sources[`${dir}${entry.name}`] = readFileSync(join(root, dir, entry.name), 'utf8')
      }
    }
  }
  walk(SPEC_DIR, false)
  walk(HELPER_DIR, true)
  return sources
}

/** Normalises the JSON of `gh pr view --json files,body` (or `{}` when gh failed). */
export function parsePr(json) {
  const pr = json ?? {}
  return {
    files: Array.isArray(pr.files) ? pr.files.map(file => (typeof file === 'string' ? file : file.path)) : null,
    filesComplete: pr.filesComplete === true,
    body: typeof pr.body === 'string' ? pr.body : '',
    baseRefName: typeof pr.baseRefName === 'string' && pr.baseRefName ? pr.baseRefName : 'main',
    headRefOid: typeof pr.headRefOid === 'string' && pr.headRefOid ? pr.headRefOid : 'HEAD',
  }
}

/** `git` runner of a checkout and the merge base of the PR head with its base branch (`undefined` when git cannot tell). */
function gitAtMergeBase(baseRef, head, root) {
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })
  let mergeBase
  for (const ref of [`origin/${baseRef}`, baseRef]) {
    try {
      mergeBase = git('merge-base', ref, head).trim()
      break
    } catch {
      // try the next candidate
    }
  }
  return { git, mergeBase }
}

/**
 * Judges a changed `.vue` file from the diff against the merge base of the PR head and its base branch.
 * Anything git cannot answer (object missing, no remote ref) counts as "not style-only" with `failed: true`.
 * @param {string} baseRef @param {string} head
 */
export function vueStyleJudge(baseRef, head, root = ROOT) {
  const { git, mergeBase } = gitAtMergeBase(baseRef, head, root)
  const judge = (file) => {
    const fail = { styleOnly: false, docOnly: false, failed: true }
    if (!mergeBase) return fail
    const show = (rev) => {
      try {
        return git('show', `${rev}:${file}`)
      } catch (error) {
        // an absent file (added or deleted on that side) is empty; an unreadable revision is a failure
        if (!git('ls-tree', rev, '--', file).trim()) return ''
        throw error
      }
    }
    try {
      const [was, is] = [show(mergeBase), show(head)]
      const kind = vueChangeKind(was, is)
      return { styleOnly: kind === 'style', docOnly: kind === 'doc', docChanged: kind !== 'code' && docBlockChanged(was, is), failed: false }
    } catch {
      return fail
    }
  }
  return judge
}

/**
 * The labels and test ids a PR changed (#525), read from the diff of the head against the merge base: the values
 * of changed locale files (`localeStrings`) and the `data-testid` values of changed source files (`testIdStrings`).
 * A file git cannot read is named in `failed` and adds nothing. Anything below `tests/` and docs add no strings.
 * @param {string} baseRef @param {string} head
 * @returns {(files: string[]) => { strings: string[], failed: string[] }}
 */
export function changedTextStrings(baseRef, head, root = ROOT) {
  const { git, mergeBase } = gitAtMergeBase(baseRef, head, root)
  /** a revision's file as parsed JSON; an absent file is `{}` and an unreadable revision throws */
  const showJson = (rev, file) => {
    try {
      return JSON.parse(git('show', `${rev}:${file}`))
    } catch (error) {
      if (!git('ls-tree', rev, '--', file).trim()) return {}
      throw error
    }
  }
  return (files) => {
    const strings = new Set()
    const failed = []
    for (const file of files) {
      const locale = LOCALE_FILE.test(file)
      if (!locale && (file.startsWith('tests/') || isDocsOnly(file) || !TESTID_SOURCE.test(file))) continue
      try {
        if (!mergeBase) throw new Error('no merge base')
        const found = locale
          ? localeStrings(showJson(mergeBase, file), showJson(head, file))
          : testIdStrings(git('diff', '--no-color', '-U0', mergeBase, head, '--', file))
        found.forEach(string => strings.add(string))
      } catch {
        failed.push(file)
      }
    }
    return { strings: [...strings].sort(), failed }
  }
}

/**
 * Spec files a gate progress file records as passed (#830): every test of the file ended as expected, in this run or an
 * earlier run of the same head and spec list (`scripts/e2e-gate-reporter.mjs` writes the lines). A line cut off by a
 * killed run, or of another shape, is ignored; a spec without a `begin` count is never done.
 * @param {string} text
 * @returns {string[]} spec basenames, sorted
 */
export function parseProgress(text) {
  /** @type {Map<string, number>} */
  const totals = new Map()
  /** @type {Map<string, Set<string>>} */
  const passed = new Map()
  for (const line of text.split('\n')) {
    let entry
    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }
    if (entry?.begin && typeof entry.begin === 'object') {
      for (const [spec, count] of Object.entries(entry.begin)) {
        if (Number.isInteger(count) && count > 0) totals.set(spec, count)
      }
    } else if (typeof entry?.ok === 'string' && typeof entry.id === 'string') {
      passed.set(entry.ok, (passed.get(entry.ok) ?? new Set()).add(entry.id))
    }
  }
  return [...totals].filter(([spec, count]) => (passed.get(spec)?.size ?? 0) >= count).map(([spec]) => spec).sort()
}

/**
 * Playwright arguments of a gate run that resumes (#830): the decision's flags plus only the spec files that have not
 * passed yet, and the progress reporter next to `line` when one is given. Without progress the decision's own args stay
 * (a full tier keeps "the whole suite"); `rest` empty means nothing is left to run, and the caller must not start
 * Playwright with `args` then (no spec file would mean the whole suite).
 * With `workload` the worker flag is decided again for the load at run start (#1283): the decision is made before the
 * lock wait and the slot drain, while the runs the gate then waits for still load the machine, so its `--workers=2`
 * halved runs that started on a quiet Mac. Only that flag changes; the spec list and the other flags stay.
 * @param {{ specs: string[], args: string[] }} decision the gate's decision
 * @param {string[]} passed spec basenames recorded as passed (`parseProgress`)
 * @param {string} [reporter] absolute path of `scripts/e2e-gate-reporter.mjs`
 * @param {{ load: number, cpus: number }} [workload] 1-minute load average and CPU count when the run starts
 * @returns {{ done: string[], rest: string[], args: string[], workers?: string }}
 */
export function resumeArgs(decision, passed, reporter = '', workload = undefined) {
  const kept = new Set(passed)
  const done = decision.specs.filter(spec => kept.has(spec))
  const rest = decision.specs.filter(spec => !kept.has(spec))
  const withReporter = arg => (reporter && arg === '--reporter=line' ? `--reporter=line,${reporter}` : arg)
  let base = decision.args
  let workers
  if (workload) {
    const chosen = workerArgs(workload)
    const others = base.filter(arg => !arg.startsWith('--workers'))
    const at = others.findIndex(arg => !arg.startsWith('-')) // the worker flag goes before the spec files, as e2eArgs puts it
    base = at === -1 ? [...others, ...chosen] : [...others.slice(0, at), ...chosen, ...others.slice(at)]
    const load = workload.load.toFixed(1)
    workers = chosen.length ? `2 (load ${load} > ${workload.cpus} cpus)` : `default (load ${load} <= ${workload.cpus} cpus)`
  }
  const flags = base.filter(arg => arg.startsWith('-')).map(withReporter)
  const args = done.length === 0 ? base.map(withReporter) : [...flags, ...rest.map(name => `${SPEC_DIR}${name}${SPEC_SUFFIX}`)]
  return workers === undefined ? { done, rest, args } : { done, rest, args, workers }
}

/**
 * The load at run start (#1283): the 1-minute average lags, so right after the runs the gate waited for have ended it
 * still reads their load. While it is above the CPU count and still falling, wait one poll and read again, for at most
 * `maxSeconds`; two readings in a row that do not fall (a busy machine; one equal reading can be the average's own
 * update step) end the wait. Without `maxSeconds` it reads once.
 * @param {{ read: () => number, cpus: number, maxSeconds?: number, pollSeconds?: number, sleep?: (seconds: number) => Promise<void> }} options
 * @returns {Promise<{ load: number, waited: number }>}
 */
export async function settleLoad({ read, cpus, maxSeconds = 0, pollSeconds = 5, sleep = seconds => new Promise(done => setTimeout(done, seconds * 1000)) }) {
  let load = read()
  let waited = 0
  let flat = 0
  while (load > cpus && waited + pollSeconds <= maxSeconds) {
    await sleep(pollSeconds)
    waited += pollSeconds
    const next = read()
    flat = next < load ? 0 : flat + 1
    load = next
    if (flat >= 2) break
  }
  return { load, waited }
}

/**
 * The coverage input of the CLI (#1241): the record pinned to the PR head, else the newest of `main` (`resolveRecord`).
 * Only read when the decision can use it (not for `E2E_GATE=full` or an unresolved list); never throws.
 * @param {ReturnType<typeof parsePr>} parsed
 */
function gateCoverage(parsed) {
  if (process.env.E2E_GATE === 'full' || !parsed.files || parsed.files.length === 0) return undefined
  try {
    const { record, runId, cause } = resolveRecord({ head: parsed.headRefOid, cacheDir: join(commonDir(ROOT), 'e2e-coverage'), env: process.env })
    if (!record) return { missing: cause }
    return { specsFor: coverageSelector(record, parsed.baseRefName, parsed.headRefOid, ROOT), runId, commit: record.commit }
  } catch (error) {
    return { missing: `coverage failed: ${error instanceof Error ? error.message : error}` }
  }
}

function readStdin() {
  return new Promise((resolve) => {
    let data = ''
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', chunk => (data += chunk))
    process.stdin.on('end', () => resolve(data))
  })
}

async function main() {
  const [command, arg] = process.argv.slice(2)
  if (command === 'summary') {
    console.log(JSON.stringify(parseSummary(readFileSync(arg, 'utf8'))))
    return
  }
  if (command === 'run-args') {
    const decision = JSON.parse(await readStdin())
    let progress = ''
    try {
      progress = readFileSync(arg, 'utf8')
    } catch {
      // no earlier run of this head and spec list
    }
    // E2E_GATE_RUN_LOAD: test seam for the load at run start (#1283), named in `workers` when set; the decision's own
    // load reading has none. E2E_GATE_RUN_SETTLE_SECONDS: how long `settleLoad` may wait (the hook sets it on its first call only).
    const seam = Number.parseFloat(process.env.E2E_GATE_RUN_LOAD ?? '')
    const settle = Number.parseInt(process.env.E2E_GATE_RUN_SETTLE_SECONDS ?? '', 10)
    const { load, waited } = await settleLoad({
      read: Number.isFinite(seam) ? () => seam : () => loadavg()[0], cpus: cpus().length, maxSeconds: Number.isFinite(settle) && settle > 0 ? settle : 0,
    })
    const plan = resumeArgs(decision, parseProgress(progress), process.argv[4] ?? '', { load, cpus: cpus().length })
    const notes = [waited > 0 ? `after ${waited} s for the load to settle` : '', Number.isFinite(seam) ? 'E2E_GATE_RUN_LOAD' : ''].filter(Boolean)
    if (notes.length > 0) plan.workers = `${plan.workers}, ${notes.join(', ')}`
    console.log(JSON.stringify(plan))
    return
  }
  let pr
  try {
    pr = JSON.parse(await readStdin())
  } catch {
    // unparsable gh output counts as an unresolved file list
  }
  const config = JSON.parse(readFileSync(join(ROOT, '.claude/hooks/e2e-gate.json'), 'utf8'))
  const sources = readE2eSources()
  const existingSpecs = Object.keys(sources).map(specName).filter(Boolean).sort()
  const parsed = parsePr(pr)
  const isStyleOnlyVueFile = vueStyleJudge(parsed.baseRefName, parsed.headRefOid)
  const specsImportingHelper = helpers => specsImportingHelpers(helpers, sources)
  const changedStrings = changedTextStrings(parsed.baseRefName, parsed.headRefOid)
  const findByText = strings => specsMentioning(strings, sources)
  const decision = selectE2e({ ...parsed, base: parsed.baseRefName, config, existingSpecs, env: process.env, isStyleOnlyVueFile, specsImportingHelper, changedStrings, specsMentioning: findByText, coverage: gateCoverage(parsed) })
  const files = decision.tier === 'full' ? [] : decision.specs.map(name => `tests/e2e/${name}${SPEC_SUFFIX}`)
  const args = decision.tier === 'skip' || decision.tier === 'style' ? [] : e2eArgs({ files, load: loadavg()[0], cpus: cpus().length })
  console.log(JSON.stringify({ ...decision, args }))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main()
