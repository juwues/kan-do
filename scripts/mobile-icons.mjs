#!/usr/bin/env node
// Renders the iOS and Android app icons from `public/favicon.svg` (the app icon cropped to its body,
// docs/design/app-icon/README.md) and writes them into the committed mobile projects (#1269). The desktop icons in
// `src-tauri/icons/` are never touched: `cargo tauri icon` writes into a temp folder and only its `ios/` and `android/`
// output is copied.
//   iOS      src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset/*.png   an opaque full-bleed square (iOS rounds it;
//            it fills transparency with black), the same crop as public/apple-touch-icon.png
//   Android  src-tauri/gen/android/app/src/main/res/                         an adaptive icon: the stack on transparent
//            in front (inside the 66 dp safe circle every launcher mask keeps) over the forest body; the legacy
//            ic_launcher.png / ic_launcher_round.png (Android 7) are cut from the same layers
// Run after the icon changes: `npm run icons:mobile`. Opacity and sizes are pinned by tests/config/mobile-icons.test.ts.
import { cpSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { FOREST, bodyOnly, dataUrl, fullBleed, stackOnly } from './app-icon-svg.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const IOS_SET = join(root, 'src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset')
const ANDROID_RES = join(root, 'src-tauri/gen/android/app/src/main/res')

// iOS: the body square, as apple-touch-icon.png.
const IOS = fullBleed('100 100 824 824')
// Android: an adaptive icon is a 108 dp layer of which every launcher mask keeps at least the centred 66 dp circle.
// The farthest drawn point of the stack lies about 430 units from the body centre (512, 512), so a 1408-unit view box
// (radius 33/108 of it = 430) centred on the body keeps the whole stack inside that circle. Foreground and background
// share the view box, so the stack sits on the body's gradient where it does in the master.
const ADAPTIVE_VIEWBOX = '-192 -192 1408 1408'
// The legacy launcher icon is 48 dp: its pixel size per density folder.
const LEGACY_SIZES = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 }

const tmp = mkdtempSync(join(tmpdir(), 'kd-mobile-icons-'))
const browser = await chromium.launch()
const page = await browser.newPage({ deviceScaleFactor: 1 })

async function render(file, { svg, size = 1024, background }) {
  await page.setViewportSize({ width: size, height: size })
  await page.setContent(`<!doctype html><html><body style="margin:0;width:${size}px;height:${size}px;background:${background ?? 'transparent'}">
    <img src="${dataUrl(svg)}" width="${size}" height="${size}" style="display:block"></body></html>`)
  await page.locator('img').evaluate((img) => img.decode())
  writeFileSync(join(tmp, file), await page.screenshot({ omitBackground: !background }))
}

try {
  await render('ios.png', { svg: IOS, background: FOREST })
  await render('android-fg.png', { svg: stackOnly(ADAPTIVE_VIEWBOX) })
  await render('android-bg.png', { svg: bodyOnly(ADAPTIVE_VIEWBOX), background: FOREST })
  await browser.close()

  // `cargo tauri icon` manifest: `default` feeds iOS (and the desktop set, discarded here), the two layers feed Android.
  // `android_fg_scale: 100` keeps the foreground as rendered (the view box already sets the safe zone).
  writeFileSync(join(tmp, 'icon.json'), JSON.stringify({
    default: 'ios.png',
    bg_color: FOREST,
    android_fg: 'android-fg.png',
    android_bg: 'android-bg.png',
    android_fg_scale: 100,
  }))
  const out = join(tmp, 'out')
  const cli = spawnSync('npm', ['run', '--silent', 'tauri', '--', 'icon', join(tmp, 'icon.json'), '-o', out], { cwd: root, stdio: 'inherit' })
  if (cli.status !== 0) throw new Error(`cargo tauri icon failed (exit ${cli.status})`)

  // The CLI keeps an alpha channel even on an opaque source; an iOS app icon must have none (App Store validation).
  const flat = spawnSync('magick', ['mogrify', '-background', FOREST, '-alpha', 'remove', '-alpha', 'off', '-define', 'png:color-type=2', '-strip', join(out, 'ios', '*.png')], { stdio: 'inherit' })
  if (flat.status !== 0) throw new Error('magick mogrify failed: ImageMagick (`brew install imagemagick`) flattens the iOS icons')

  // Legacy icons (Android 7, API 24-25, which ignores the adaptive icon): the CLI shrinks the iOS square into a blurred
  // rounded square. Cut them from the adaptive layers instead: the 72 dp a launcher shows of the 108 dp layer, scaled to
  // the 48 dp legacy size, as a rounded square (`ic_launcher`) and a circle (`ic_launcher_round`).
  for (const [density, size] of Object.entries(LEGACY_SIZES)) {
    const dir = join(out, 'android', `mipmap-${density}`)
    const shown = size * 72 / 48
    const shapes = { 'ic_launcher.png': `roundrectangle 0,0,${size - 1},${size - 1},${size * 0.18},${size * 0.18}`, 'ic_launcher_round.png': `circle ${size / 2},${size / 2} ${size / 2},0` }
    for (const [file, shape] of Object.entries(shapes)) {
      const legacy = spawnSync('magick', [
        join(dir, 'ic_launcher_background.png'), join(dir, 'ic_launcher_foreground.png'), '-composite',
        '-gravity', 'center', '-crop', `${shown}x${shown}+0+0`, '+repage', '-filter', 'Lanczos', '-resize', `${size}x${size}`,
        '(', '-size', `${size}x${size}`, 'xc:none', '-fill', 'white', '-draw', shape, ')', '-compose', 'DstIn', '-composite', '-strip',
        join(dir, file),
      ], { stdio: 'inherit' })
      if (legacy.status !== 0) throw new Error(`magick failed on mipmap-${density}/${file}`)
    }
  }

  for (const file of readdirSync(join(out, 'ios'))) cpSync(join(out, 'ios', file), join(IOS_SET, file))
  cpSync(join(out, 'android'), ANDROID_RES, { recursive: true })
  console.log(`iOS: ${readdirSync(join(out, 'ios')).length} files -> ${IOS_SET}`)
  console.log(`Android: ${readdirSync(join(out, 'android')).join(', ')} -> ${ANDROID_RES}`)
} finally {
  if (process.env.KEEP_ICON_TMP) console.log(`sources kept in ${tmp}`)
  else rmSync(tmp, { recursive: true, force: true })
}
