#!/usr/bin/env node
// Renders the web app icons and the share image from `public/favicon.svg` (the app icon cropped to its body,
// docs/design/app-icon/README.md) with the repo's Playwright Chromium, so the SVG filters render as in a browser.
// Run after the icon changes: `node scripts/pwa-icons.mjs`. Output (all in `public/`):
//   icon-192.png, icon-512.png          purpose "any": the rounded body, transparent corners (as the favicon)
//   icon-maskable-192.png, -512.png     purpose "maskable": full-bleed forest, the stack inside the 80 % safe circle
//   apple-touch-icon.png (180)          full-bleed square, opaque; iOS rounds the corners itself
//   og-image.png (1200 x 630)           the icon centred on the paper canvas (paper-100), for link previews
// Sizes and manifest fields are pinned by tests/config/web-manifest.test.ts.
import { writeFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { FOREST, PAPER, dataUrl, favicon, fullBleed, pub } from './app-icon-svg.mjs'

// The farthest drawn point of the stack lies about 430 units from the body centre (512, 512). A maskable icon keeps
// its content inside a circle of 40 % of its size, so the view box is 1100 units (radius 440), centred on the body.
const MASKABLE = fullBleed('-38 -38 1100 1100')
const SQUARE = fullBleed('100 100 824 824')

const browser = await chromium.launch()
const page = await browser.newPage({ deviceScaleFactor: 1 })

async function render(file, { svg, width, height = width, iconSize = width, background }) {
  await page.setViewportSize({ width, height })
  await page.setContent(`<!doctype html><html><body style="margin:0;width:${width}px;height:${height}px;display:grid;place-items:center;background:${background ?? 'transparent'}">
    <img src="${dataUrl(svg)}" width="${iconSize}" height="${iconSize}" style="display:block${iconSize < width ? ';filter:drop-shadow(0 12px 28px rgb(23 19 14 / 0.18))' : ''}"></body></html>`)
  await page.locator('img').evaluate((img) => img.decode())
  writeFileSync(pub(file), await page.screenshot({ omitBackground: !background }))
  console.log(`public/${file} ${width}x${height}`)
}

for (const size of [192, 512]) {
  await render(`icon-${size}.png`, { svg: favicon, width: size })
  await render(`icon-maskable-${size}.png`, { svg: MASKABLE, width: size, background: FOREST })
}
await render('apple-touch-icon.png', { svg: SQUARE, width: 180, background: FOREST })
// Share image: the icon at 360 px on paper, centred; the name is on the icon's card.
await render('og-image.png', { svg: favicon, width: 1200, height: 630, iconSize: 360, background: PAPER })

await browser.close()
