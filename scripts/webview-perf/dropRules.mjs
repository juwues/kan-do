/**
 * `--drop-rules <regex>` of the webview-perf runners (#1160): deletes every style rule whose selector matches the regex,
 * before the drags, to bisect a restyle cause (docs/perf/2026-12-webview-drag-profile.md: the `:has()` rules of the card
 * were found in 4 runs this way). `server.mjs` serves this function's source inside the harness (`window.__perfDropRules`),
 * so it must stay self-contained: no imports, no outer names. Rules nested in `@media`/`@supports`/`@layer`, in CSS
 * nesting and `@import`ed sheets are visited; a sheet the page may not read (cross-origin) is skipped and counted.
 *
 * `root` is the document (anything with `styleSheets` and optionally `adoptedStyleSheets`), `source` the regex source.
 * Returns `{ count, samples, skippedSheets }`; `samples` holds up to 10 selectors that went.
 */
export function dropRules(root, source) {
  const pattern = new RegExp(source)
  const samples = []
  let count = 0
  let skippedSheets = 0
  const walk = (container) => {
    // from the end, so a deleted index never shifts a rule still to be visited
    for (let i = container.cssRules.length - 1; i >= 0; i--) {
      const rule = container.cssRules[i]
      if (typeof rule.selectorText === 'string' && pattern.test(rule.selectorText)) {
        container.deleteRule(i)
        count++
        if (samples.length < 10) samples.push(rule.selectorText)
      } else if (rule.cssRules) {
        walk(rule)
      } else if (rule.styleSheet) {
        // an `@import`ed sheet
        try {
          walk(rule.styleSheet)
        } catch {
          skippedSheets++
        }
      }
    }
  }
  for (const sheet of [...root.styleSheets, ...(root.adoptedStyleSheets ?? [])]) {
    try {
      walk(sheet)
    } catch {
      skippedSheets++
    }
  }
  return { count, samples, skippedSheets }
}
