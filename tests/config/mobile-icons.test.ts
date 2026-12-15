// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { inflateSync } from 'node:zlib'

// The iOS and Android app icons (#1269): the kan-do icon from docs/design/app-icon/, not Tauri's placeholder.
// Regenerate with `npm run icons:mobile` (scripts/mobile-icons.mjs).

const root = resolve(__dirname, '../..')
const iosSet = resolve(root, 'src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset')
const androidRes = resolve(root, 'src-tauri/gen/android/app/src/main/res')

// Width, height and colour type from a PNG's IHDR chunk (colour type 2 = RGB without alpha, 6 = RGBA)
function png(path: string) {
  const buf = readFileSync(path)
  expect(buf.subarray(1, 4).toString('ascii'), `${path} is a PNG`).toBe('PNG')
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), colourType: buf[25] }
}

// The top-left pixel of an 8-bit RGB PNG: the first pixel of the first row equals its stored bytes under every filter
// type (no row above, nothing to its left). Tauri's placeholder was white there; the kan-do icon is forest.
function topLeft(path: string) {
  const buf = readFileSync(path)
  const idat: Buffer[] = []
  for (let at = 8; at < buf.length;) {
    const length = buf.readUInt32BE(at)
    if (buf.subarray(at + 4, at + 8).toString('ascii') === 'IDAT') idat.push(buf.subarray(at + 8, at + 8 + length))
    at += 12 + length
  }
  const [, r, g, b] = inflateSync(Buffer.concat(idat))
  return { r: r!, g: g!, b: b! }
}

describe('iOS app icon set', () => {
  const contents = JSON.parse(readFileSync(resolve(iosSet, 'Contents.json'), 'utf8')) as {
    images: Array<{ size: string, scale: string, filename?: string }>
  }

  it('lists a file for every slot of Contents.json', () => {
    for (const image of contents.images) {
      expect(image.filename, `${image.size}@${image.scale}`).toBeTruthy()
      expect(existsSync(resolve(iosSet, image.filename!)), image.filename).toBe(true)
    }
  })

  for (const image of contents.images) {
    it(`${image.filename} is opaque and ${image.size} at ${image.scale}`, () => {
      const { width, height, colourType } = png(resolve(iosSet, image.filename!))
      const side = Math.round(Number(image.size.split('x')[0]) * Number(image.scale.replace('x', '')))
      expect(`${width}x${height}`).toBe(`${side}x${side}`)
      // iOS fills transparency with black, and App Store validation refuses an icon with an alpha channel
      expect(colourType).toBe(2)
    })
  }

  it('is the full-bleed forest body, not the Tauri placeholder', () => {
    const { r, g, b } = topLeft(resolve(iosSet, 'AppIcon-512@2x.png'))
    expect(g).toBeGreaterThan(r)
    expect(g).toBeGreaterThan(b)
    expect(r + g + b).toBeLessThan(450) // a dark green, not white
  })
})

describe('Android launcher icon', () => {
  const densities = ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi'] as const
  const legacy = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 }

  it('is an adaptive icon from the foreground and background layers', () => {
    const xml = readFileSync(resolve(androidRes, 'mipmap-anydpi-v26/ic_launcher.xml'), 'utf8')
    expect(xml).toContain('<foreground android:drawable="@mipmap/ic_launcher_foreground"/>')
    expect(xml).toContain('<background android:drawable="@mipmap/ic_launcher_background"/>')
  })

  for (const density of densities) {
    it(`mipmap-${density} has the layers at 108 dp and the legacy icon at 48 dp`, () => {
      const dir = resolve(androidRes, `mipmap-${density}`)
      const layer = legacy[density] * 108 / 48
      for (const name of ['ic_launcher_foreground.png', 'ic_launcher_background.png']) {
        const { width, height } = png(resolve(dir, name))
        expect(`${width}x${height}`, name).toBe(`${layer}x${layer}`)
      }
      const { width } = png(resolve(dir, 'ic_launcher.png'))
      expect(width).toBe(legacy[density])
    })
  }

  it('keeps no Android Studio template launcher drawables', () => {
    for (const dir of readdirSync(androidRes).filter(d => d.startsWith('drawable'))) {
      expect(readdirSync(resolve(androidRes, dir)).filter(f => f.startsWith('ic_launcher')), dir).toEqual([])
    }
  })
})
