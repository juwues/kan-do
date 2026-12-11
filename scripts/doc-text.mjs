/**
 * The text format of a doc block's `@usage` and `@avoid` (#1188; rule: `.claude/rules/ui-patterns.md` "Doc block"):
 * plain prose, a bullet list (each line that starts with `- ` is a bullet, an indented line continues the bullet above
 * it), or a lead line followed by bullets. Text between backticks is code. A blank line starts a new paragraph.
 * The same text stays readable as plain text: `npm run ui:find` prints it through `docTextLines`, `/ui` renders it
 * through `docTextBlocks` and `codeRuns` (dev-tools/ui-catalog/DocText.vue). Pure: no Node API, the catalog page imports it.
 */

/** @typedef {{ kind: 'paragraph', text: string } | { kind: 'list', items: string[] }} DocTextBlock */
/** @typedef {{ code: boolean, text: string }} DocTextRun */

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
