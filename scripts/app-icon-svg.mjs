// The app icon as SVG variants, derived from `public/favicon.svg` (the master cropped to its body,
// docs/design/app-icon/README.md). Shared by `scripts/pwa-icons.mjs` (web app icons) and `scripts/mobile-icons.mjs`
// (the iOS and Android app icons), which render them with the repo's Playwright Chromium.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const pub = (name) => fileURLToPath(new URL(`../public/${name}`, import.meta.url))
export const favicon = readFileSync(pub('favicon.svg'), 'utf8')

// The favicon draws the body and its sheen through the rounded clip paths and an outer drop shadow (`filter-1`).
const BODY = /<g filter="url\(#filter-1\)"><g><g clip-path="url\(#clip-path-1\)"><rect [^>]*\/><\/g><\/g><\/g>/
const SHEEN = /<g><g clip-path="url\(#clip-path-2\)"><rect [^>]*\/><\/g><\/g>/
// Everything after the sheen up to the end of the layer: the two sheets, the front card and the check.
const STACK = /<g filter="url\(#filter-2\)">[\s\S]*(?=<\/g><\/svg>\s*$)/

if (!BODY.test(favicon) || !SHEEN.test(favicon) || !STACK.test(favicon)) {
  throw new Error('favicon.svg changed its structure: update scripts/app-icon-svg.mjs')
}

const square = (viewBox, fill) => {
  const [x, y, w, h] = viewBox.split(' ').map(Number)
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`
}

/** The whole icon with the body painted square over the view box: no rounded corners, no outer shadow. */
export function fullBleed(viewBox) {
  return favicon
    .replace(/viewBox="[^"]*"/, `viewBox="${viewBox}"`)
    .replace(BODY, square(viewBox, 'url(#body)'))
    .replace(SHEEN, square(viewBox, 'url(#sheen)'))
}

/** Only the stack (sheets, card, check) on transparent: an Android adaptive icon's foreground layer. */
export function stackOnly(viewBox) {
  return favicon
    .replace(/viewBox="[^"]*"/, `viewBox="${viewBox}"`)
    .replace(BODY, '')
    .replace(SHEEN, '')
}

/** Only the body and its sheen, full-bleed: an Android adaptive icon's background layer. */
export function bodyOnly(viewBox) {
  return fullBleed(viewBox).replace(STACK, '')
}

// Behind the full-bleed icons, never visible: an opaque page makes the PNG opaque (iOS fills transparency with black).
export const FOREST = '#15361f'
export const PAPER = '#f3efe6'

export const dataUrl = (svg) => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
