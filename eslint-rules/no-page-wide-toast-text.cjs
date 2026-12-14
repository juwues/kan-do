/**
 * @fileoverview Forbid a page-wide `page.getByText(...)` on toast text in E2E specs (#1243; watch list items 360, 366).
 *
 * Nuxt UI keeps a hidden live-region copy of every toast, so `page.getByText('<toast text>')` matches twice, or passes
 * only in the first frames before the copy appears; it broke after a Nuxt UI bump. Toast text is asserted inside the
 * list: `page.locator('[data-slot="viewport"]').getByText(...)` (`.claude/rules/e2e.md` "Toast text").
 *
 * The toast texts come from the source at lint time: every `toast.add(...)` call in components/, composables/, lib/,
 * pages/, plugins/, layouts/ and app.vue, the first argument of the `t(...)` / `translate(...)` call behind its `title:`
 * and `description:` (each quoted key in it, so a ternary between two keys counts both; a template key counts as its
 * static prefix, every message below it), resolved in i18n/locales/de.json and en.json. Plural forms split at ` | `, a
 * `{param}` matches anything.
 *
 * Reported: `page.getByText(<literal>)` called directly on `page`, where the literal (a string, a template without
 * expressions, or a regex) matches a toast text: a string is contained in one (case-insensitive, as Playwright matches),
 * with `{ exact: true }` equal to one; a regex matches one with its placeholders filled.
 *
 * Not caught: a toast whose key is fully dynamic (`translate(messageKey)`, `translate(META[x].key)`); a toast built from a
 * caller's text; a variable argument; a locator not named `page`. A guard for the class, not a proof.
 */
'use strict'

const { readdirSync, readFileSync } = require('node:fs')
const { join, resolve } = require('node:path')

const ROOT = resolve(__dirname, '..')
const SOURCE_DIRS = ['components', 'composables', 'lib', 'pages', 'plugins', 'layouts']
const SOURCE_FILES = ['app.vue']
const LOCALES = ['i18n/locales/de.json', 'i18n/locales/en.json']

/** Text of every `.ts` / `.vue` file below the source dirs of `root`. */
function readSources(root) {
  const texts = []
  const walk = (dir) => {
    let entries
    try {
      entries = readdirSync(join(root, dir), { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const rel = `${dir}/${entry.name}`
      if (entry.isDirectory()) walk(rel)
      else if (/\.(ts|vue)$/.test(entry.name) && !/\.(test|spec)\.ts$/.test(entry.name)) texts.push(readFileSync(join(root, rel), 'utf8'))
    }
  }
  for (const dir of SOURCE_DIRS) walk(dir)
  for (const file of SOURCE_FILES) {
    try {
      texts.push(readFileSync(join(root, file), 'utf8'))
    } catch { /* not there */ }
  }
  return texts
}

/** The text of the argument list of every `toast.add(` / `toast?.add(` call, up to its closing parenthesis. */
function toastCalls(text) {
  const calls = []
  const start = /\btoast\??\.add\(/g
  let match
  while ((match = start.exec(text)) !== null) {
    let depth = 1
    let i = start.lastIndex
    let quote = ''
    for (; i < text.length && depth > 0; i++) {
      const c = text[i]
      if (quote) {
        if (c === '\\') i++
        else if (c === quote) quote = ''
      } else if (c === '\'' || c === '"' || c === '`') quote = c
      else if (c === '(') depth++
      else if (c === ')') depth--
    }
    calls.push(text.slice(start.lastIndex, i - 1))
  }
  return calls
}

/**
 * Locale keys a toast call shows: for each `title:` / `description:` followed by `t(` / `translate(` / `$t(`, the quoted
 * keys of that call's first argument. A template key with `${...}` becomes its prefix, ending in a dot.
 */
function toastKeys(call) {
  const keys = []
  const prop = /\b(?:title|description)\s*:\s*\$?(?:t|translate)\(/g
  let match
  while ((match = prop.exec(call)) !== null) {
    // the first argument: up to the first top-level comma or the closing parenthesis
    let depth = 0
    let i = prop.lastIndex
    let quote = ''
    for (; i < call.length; i++) {
      const c = call[i]
      if (quote) {
        if (c === '\\') i++
        else if (c === quote) quote = ''
      } else if (c === '\'' || c === '"' || c === '`') quote = c
      else if (c === '(' || c === '[' || c === '{') depth++
      else if (c === ')' || c === ']' || c === '}') {
        if (depth === 0) break
        depth--
      } else if (c === ',' && depth === 0) break
    }
    const arg = call.slice(prop.lastIndex, i)
    for (const lit of arg.matchAll(/'([^'\\]*)'|"([^"\\]*)"|`([^`\\]*)`/g)) {
      const value = lit[1] ?? lit[2] ?? lit[3]
      const dollar = value.indexOf('${')
      if (dollar === -1) keys.push(value)
      else {
        const prefix = value.slice(0, value.lastIndexOf('.', dollar) + 1)
        if (prefix.includes('.')) keys.push(prefix)
      }
    }
  }
  return keys
}

/** Every leaf message of a locale tree, keyed by its dotted path. */
function flatten(tree, prefix = '', out = new Map()) {
  for (const [key, value] of Object.entries(tree)) {
    const path = `${prefix}${key}`
    if (typeof value === 'string') out.set(path, value)
    else if (value && typeof value === 'object') flatten(value, `${path}.`, out)
  }
  return out
}

/** The messages a key names: the leaf itself, every leaf below it, or (a prefix ending in a dot) every leaf below that. */
function messagesFor(key, messages) {
  const found = []
  const below = key.endsWith('.') ? key : `${key}.`
  for (const [path, value] of messages) if (path === key || path.startsWith(below)) found.push(value)
  return found
}

/** A message as its plural forms, each split into the fixed text around its `{param}` placeholders. */
function templates(message) {
  return message.split(/\s\|\s/).map(form => form.split(/\{[^{}]*\}/))
}

/**
 * The toast texts of a checkout, as segment lists (`['Danke, dein Feedback ist angelegt: #', '.']`).
 * @param {string} root
 * @returns {string[][]}
 */
function loadToastTexts(root = ROOT) {
  const messages = new Map()
  for (const file of LOCALES) {
    try {
      for (const [path, value] of flatten(JSON.parse(readFileSync(join(root, file), 'utf8')))) messages.set(`${file}:${path}`, value)
    } catch { /* a missing locale reads as empty */ }
  }
  const byLocale = LOCALES.map(file => new Map([...messages].filter(([k]) => k.startsWith(`${file}:`)).map(([k, v]) => [k.slice(file.length + 1), v])))
  const keys = new Set(readSources(root).flatMap(text => toastCalls(text).flatMap(toastKeys)))
  const texts = []
  const seen = new Set()
  for (const key of keys) {
    for (const locale of byLocale) {
      for (const message of messagesFor(key, locale)) {
        for (const segments of templates(message)) {
          const id = segments.join('\u0000')
          if (!seen.has(id) && segments.join('').trim() !== '') {
            seen.add(id)
            texts.push(segments)
          }
        }
      }
    }
  }
  return texts
}

const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const normalize = s => s.replace(/\s+/g, ' ')

/** Whether a string argument of `getByText` hits a toast text: contained in one (exact: equal to one). */
function stringHits(literal, segments, exact) {
  const text = normalize(literal).trim()
  if (text === '') return false
  const whole = new RegExp(`^${segments.map(s => escape(normalize(s))).join('.*')}$`, exact ? '' : 'i')
  if (whole.test(text)) return true
  if (exact) return false
  const lower = text.toLowerCase()
  return segments.some(segment => normalize(segment).toLowerCase().includes(lower))
}

/** Whether a regex argument of `getByText` matches a toast text with its placeholders filled. */
function regexHits(regex, segments) {
  return ['1', 'Aufgabe'].some(fill => {
    regex.lastIndex = 0
    return regex.test(segments.join(fill))
  })
}

/** Whether an options object literal sets `exact: true`. */
function isExact(node) {
  return node?.type === 'ObjectExpression' && node.properties.some(p =>
    p.type === 'Property' && !p.computed && (p.key.name === 'exact' || p.key.value === 'exact') && p.value.type === 'Literal' && p.value.value === true)
}

let cache = null

module.exports = {
  meta: {
    type: 'problem',
    docs: { description: 'Assert toast text inside the toast list, never with a page-wide getByText (#1243)' },
    schema: [],
    messages: {
      pageWide: 'Toast text asserted page-wide: Nuxt UI keeps a hidden live-region copy of every toast, so this matches twice or only in the first frames. Scope it to the list: page.locator(\'[data-slot="viewport"]\').getByText(...) (.claude/rules/e2e.md "Toast text").',
    },
  },
  loadToastTexts,
  toastKeys,
  create(context) {
    return {
      CallExpression(node) {
        const callee = node.callee
        if (callee.type !== 'MemberExpression' || callee.computed || callee.property.name !== 'getByText') return
        if (callee.object.type !== 'Identifier' || callee.object.name !== 'page') return
        const arg = node.arguments[0]
        if (!arg) return
        cache ??= loadToastTexts()
        let hit = false
        if (arg.type === 'Literal' && arg.regex) {
          let regex
          try {
            regex = new RegExp(arg.regex.pattern, arg.regex.flags)
          } catch {
            return
          }
          hit = cache.some(segments => regexHits(regex, segments))
        } else {
          const text = arg.type === 'Literal' && typeof arg.value === 'string'
            ? arg.value
            : arg.type === 'TemplateLiteral' && arg.expressions.length === 0 ? arg.quasis[0].value.cooked : null
          if (text === null) return
          const exact = isExact(node.arguments[1])
          hit = cache.some(segments => stringHits(text, segments, exact))
        }
        if (hit) context.report({ node, messageId: 'pageWide' })
      },
    }
  },
}
