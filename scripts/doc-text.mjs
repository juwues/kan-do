/**
 * The text format of a doc block's `@usage` and `@avoid` (#1188; rule: `.claude/rules/ui-patterns.md` "Doc block"):
 * plain prose, a bullet list (each line that starts with `- ` is a bullet, an indented line continues the bullet above
 * it), or a lead line followed by bullets. Text between backticks is code. A blank line starts a new paragraph.
 * The same text stays readable as plain text: `npm run ui:find` prints it through `docTextLines`, `/ui` renders it
 * through `docTextBlocks` and `codeRuns` (dev-tools/ui-catalog/DocText.vue). Pure: no Node API, the catalog page imports it.
 */

/** @typedef {{ kind: 'paragraph', text: string } | { kind: 'list', items: string[] }} DocTextBlock */
/** @typedef {{ code: boolean, text: string, link?: string }} DocTextRun */

const BULLET = /^\s*- (.*)$/

/**
 * Splits a doc text into paragraphs and bullet lists; line breaks inside a paragraph or a bullet become one space.
 * @param {string | undefined | null} text
 * @returns {DocTextBlock[]}
 */
export function docTextBlocks(text) {
  /** @type {DocTextBlock[]} */
  const blocks = []
  /** @type {DocTextBlock | null} */
  let open = null
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) {
      open = null
      continue
    }
    const bullet = BULLET.exec(raw)
    if (bullet) {
      if (open?.kind !== 'list') {
        open = { kind: 'list', items: [] }
        blocks.push(open)
      }
      open.items.push(bullet[1].trim())
    } else if (open?.kind === 'list' && /^\s/.test(raw)) {
      // an indented line continues the bullet above it
      open.items[open.items.length - 1] += ` ${line}`
    } else if (open?.kind === 'paragraph') {
      open.text += ` ${line}`
    } else {
      open = { kind: 'paragraph', text: line }
      blocks.push(open)
    }
  }
  return blocks.filter(block => (block.kind === 'list' ? block.items.some(Boolean) : block.text))
}

/**
 * Splits one paragraph or bullet into plain and code runs at its backticks; an unpaired backtick stays text.
 * @param {string} text
 * @returns {DocTextRun[]}
 */
export function codeRuns(text) {
  /** @type {DocTextRun[]} */
  const runs = []
  let rest = text
  for (;;) {
    const start = rest.indexOf('`')
    const end = start === -1 ? -1 : rest.indexOf('`', start + 1)
    if (end === -1) break
    if (start > 0) runs.push({ code: false, text: rest.slice(0, start) })
    if (end > start + 1) runs.push({ code: true, text: rest.slice(start + 1, end) })
    rest = rest.slice(end + 1)
  }
  if (rest) runs.push({ code: false, text: rest })
  return runs
}

/** A name that is more than one capitalised word (`TaskCard`, `UButton`): the only plain word that can be a component link. */
const CAMEL = /[a-z0-9][A-Z]|^[A-Z]{2}/
/** A bare tag of a component: `<TaskCard>`, `<TaskCard />`; one with attributes is a mount example and stays code. */
const BARE_TAG = /^<([A-Za-z][A-Za-z0-9]*)\s*\/?>$/

/**
 * `codeRuns` with the component names found (#1193): a code run that is exactly a name (or a bare tag of it) and a plain
 * CamelCase word that is a name carry `link: <name>`. Never the text's own component, a name that is not in `names`, a
 * one-word name in prose ("Board" is also a word) or a tag with attributes (a mount example).
 * @param {string} text
 * @param {ReadonlySet<string>} names every component name of the manifest
 * @param {string} [self] the component the text belongs to
 * @returns {DocTextRun[]}
 */
export function linkRuns(text, names, self = '') {
  const linkable = name => names.has(name) && name !== self
  return codeRuns(text).flatMap((run) => {
    if (run.code) {
      const name = BARE_TAG.exec(run.text)?.[1] ?? run.text
      return linkable(name) ? [{ ...run, link: name }] : [run]
    }
    /** @type {DocTextRun[]} */
    const out = []
    let rest = 0
    for (const match of run.text.matchAll(/[A-Za-z][A-Za-z0-9]*/g)) {
      if (!CAMEL.test(match[0]) || !linkable(match[0])) continue
      if (match.index > rest) out.push({ code: false, text: run.text.slice(rest, match.index) })
      out.push({ code: false, text: match[0], link: match[0] })
      rest = match.index + match[0].length
    }
    if (rest < run.text.length) out.push({ code: false, text: run.text.slice(rest) })
    return out
  })
}

/**
 * The component names a doc text links (`linkRuns` over every paragraph and bullet): what Avoid "names" for the Related
 * list on `/ui` and for the test that keeps a kit entry's `alternatives` in step with its Avoid (#1193).
 * @param {string | undefined | null} text
 * @param {ReadonlySet<string>} names
 * @param {string} [self]
 * @returns {Set<string>}
 */
export function linkedNames(text, names, self = '') {
  const found = new Set()
  for (const block of docTextBlocks(text)) {
    for (const part of block.kind === 'list' ? block.items : [block.text]) {
      for (const run of linkRuns(part, names, self)) if (run.link) found.add(run.link)
    }
  }
  return found
}

/**
 * The canonical form the manifest keeps (`buildManifest`): a paragraph on one line, a bullet on one `- ` line, a blank
 * line between blocks; `docTextBlocks` reads it back unchanged.
 * @param {string | undefined | null} text
 * @returns {string}
 */
export function normalizeDocText(text) {
  return docTextBlocks(text).map(block => (block.kind === 'list' ? block.items.map(item => `- ${item}`).join('\n') : block.text)).join('\n\n')
}

/**
 * The plain-text form for a terminal (`npm run ui:find`): a paragraph is one line, a bullet one `- ` line.
 * @param {string | undefined | null} text
 * @returns {string[]}
 */
export function docTextLines(text) {
  return docTextBlocks(text).flatMap(block => (block.kind === 'list' ? block.items.map(item => `- ${item}`) : [block.text]))
}
