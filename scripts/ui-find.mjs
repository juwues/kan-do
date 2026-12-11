#!/usr/bin/env node
/**
 * Search the UI kit manifest by user-task words (#79, epic #58): `npm run ui:find -- <words>`.
 *
 * First step of the Pattern check (`.claude/rules/ui-patterns.md`). Reads the manifest (`buildManifest()` in
 * scripts/ui-manifest.mjs, derived from the doc blocks on every run, no committed file; nothing is hard-coded here), scores every entry by how many query words start a word of its
 * `name`, `description`, `usage` or `avoid`, and prints the best matches: name, kind, category, source, `@usage`,
 * `@avoid` and the declared variants. The scoring is `scripts/ui-search.mjs`, shared with the `/ui` catalog search (#1192).
 */
import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { docTextLines } from './doc-text.mjs'
import { buildManifest } from './ui-manifest.mjs'
import { findEntries, queryWords } from './ui-search.mjs'

export { findEntries, queryWords }

/** A doc text (`scripts/doc-text.mjs`): prose on the label's line; a text with bullets under it, one indented line each. */
function field(label, text) {
  const lines = docTextLines(text)
  const head = `  ${`${label}:`.padEnd(10)}`
  if (lines.length <= 1) return `${head}${lines[0] ?? ''}`
  return [`  ${label}:`, ...lines.map(line => `            ${line}`)].join('\n')
}

export function formatResult({ entry, score }) {
  const variants = entry.variants?.length ? entry.variants.join(', ') : '-'
  return [
    `${entry.name}  [${entry.tier} · ${entry.kind} · ${entry.category} · ${entry.source}]  score ${score}`,
    `  path:     ${entry.path}`,
    field('usage', entry.usage),
    field('avoid', entry.avoid),
    `  variants: ${variants}`,
  ].join('\n')
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const words = queryWords(process.argv.slice(2).join(' '))
  if (!words.length) {
    console.error('usage: npm run ui:find -- <user-task words>   e.g. npm run ui:find -- "confirm destructive"')
    process.exit(2)
  }
  let manifest
  try {
    manifest = buildManifest()
  } catch (error) {
    console.error(`the manifest could not be built: ${error instanceof Error ? error.message : error}`)
    process.exit(1)
  }
  const found = findEntries(manifest, words)
  if (!found.length) {
    console.log(`no manifest entry matches "${words.join(' ')}": try other wordings, then /ui and the old searches (rule step 2)`)
  } else {
    console.log(found.slice(0, 8).map(formatResult).join('\n\n'))
  }
}
