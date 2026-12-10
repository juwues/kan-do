/**
 * The one token catalog of `/ui`: built once from the real stylesheets, read by the Tokens part and by the search
 * (#1153: a token name finds its section). Dev only, imported from `dev-tools/ui-catalog/` alone.
 *
 * Sources, in override order: Tailwind's theme, Nuxt UI's runtime CSS, then `assets/css/*` (main.css last, like the cascade).
 */
import tailwindTheme from 'tailwindcss/theme.css?raw'
import nuxtUiCss from '@nuxt/ui/runtime/index.css?raw'
import { buildTokenCatalog, splitRamps } from './tokens'
import type { TokenRef } from './searchModel'

const cssFiles = import.meta.glob('../../assets/css/*.css', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const ownSources = Object.entries(cssFiles)
  .map(([path, css]) => ({ file: path.replace('../../', ''), css }))
  // main.css holds `@theme` and the `:root` defaults and comes last, like the cascade: the partials sit above it
  .sort((a, b) => Number(a.file.endsWith('/main.css')) - Number(b.file.endsWith('/main.css')) || a.file.localeCompare(b.file))

/** How many of the app's own stylesheets were scanned. */
export const cssFileCount = ownSources.length

export const tokenCatalog = buildTokenCatalog([
  { file: 'tailwindcss/theme.css', css: tailwindTheme, vendor: 'tailwind' },
  { file: '@nuxt/ui runtime/index.css', css: nuxtUiCss },
  ...ownSources,
])

/** The colour tokens split into the app's ramps (the Palettes section) and the rest (the colour section). */
export const colorSplit = splitRamps(tokenCatalog.tokens.filter(token => token.group === 'colors'))

/** Every token name with the section that lists it: a ramp step sits under Palettes, every other token under its group. */
export const tokenRefs: TokenRef[] = [
  ...colorSplit.ramps.flatMap(ramp => ramp.steps.map(step => ({ name: step.name, section: 'palettes' }))),
  ...tokenCatalog.tokens.filter(token => !(token.group === 'colors' && !colorSplit.rest.includes(token))).map(token => ({ name: token.name, section: token.group })),
]
