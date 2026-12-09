// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { PAPER, SHEET, mainCss, rampStep, type Rgb } from './helpers/tokens'

// #1019: the one focus ring (DESIGN.md "States", `--focus-ring-color` in main.css) reaches the 3:1 of WCAG 2.2
// (SC 1.4.11 / 2.4.13) on the white sheet (sheets, dialogs, toasts) and on the paper canvas (the board). The ring is
// the primary colour at a percentage over whatever it sits on; this guard reads the token's percentage and the
// grounds from main.css, so a later change of the token, the palette or a ground cannot drop it below 3:1 unseen.
// It also checks that one unlayered rule gives every focused element that colour: Nuxt UI writes each control's ring
// colour as a layered `outline-<role>/25` utility, which only an unlayered rule overrides. Light mode only.

function luminance([r, g, b]: Rgb): number {
  const [lr = 0, lg = 0, lb = 0] = [r, g, b].map((v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb
}

function contrast(a: Rgb, b: Rgb): number {
  const [x, y] = [luminance(a), luminance(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

/** Browser alpha compositing happens on the gamma-encoded channels. */
function over(fg: Rgb, alpha: number, ground: Rgb): Rgb {
  return fg.map((v, i) => v * alpha + ground[i]! * (1 - alpha)) as Rgb
}

/** `--focus-ring-color: color-mix(in oklab, var(--ui-primary) <p>%, transparent)` as its alpha. */
function ringAlpha(): number {
  const value = mainCss.match(/--focus-ring-color:\s*([^;]+);/)?.[1]?.trim() ?? ''
  const percent = value.match(/^color-mix\(in oklab, var\(--ui-primary\) (\d+(?:\.\d+)?)%, transparent\)$/)?.[1]
  if (!percent) throw new Error(`--focus-ring-color is not the primary at a percentage: "${value}"`)
  return Number(percent) / 100
}

/** CSS outside every `@layer` block (comments dropped), where the ring rule must sit to beat Nuxt UI's layered utilities. */
function unlayeredCss(): string {
  const css = mainCss.replace(/\/\*[\s\S]*?\*\//g, '')
  let out = ''
  let i = 0
  while (i < css.length) {
    const at = css.indexOf('@layer', i)
    if (at === -1) { out += css.slice(i); break }
    out += css.slice(i, at)
    const semi = css.indexOf(';', at)
    const brace = css.indexOf('{', at)
    if (brace === -1 || (semi !== -1 && semi < brace)) { i = semi + 1; continue } // `@layer a, b;` declares the order only
    let depth = 0
    let j = brace
    for (; j < css.length; j++) {
      if (css[j] === '{') depth++
      else if (css[j] === '}' && --depth === 0) break
    }
    i = j + 1
  }
  return out
}

describe('the focus ring (#1019, DESIGN.md "States")', () => {
  const primary = rampStep('custom-forest', '500') // --ui-primary: Nuxt UI's primary-500 of the `custom-forest` ramp (app.config.ts)

  it.each([
    ['white sheet --ui-bg', SHEET],
    ['paper --ui-page-bg', PAPER],
  ] as Array<[string, Rgb]>)('reaches 3:1 against the %s', (_label, ground) => {
    expect(contrast(over(primary, ringAlpha(), ground), ground)).toBeGreaterThanOrEqual(3)
  })

  it('one unlayered rule gives every focused element the ring colour, with no specificity of its own', () => {
    // `:where()` keeps it at 0: every hand-written unlayered rule (the quiet halo of the recap stage, #612) still wins.
    expect(unlayeredCss()).toMatch(/:where\(:focus-visible\)\s*\{\s*outline-color:\s*var\(--focus-ring-color\);\s*\}/)
  })
})
