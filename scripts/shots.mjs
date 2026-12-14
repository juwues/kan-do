#!/usr/bin/env node
/**
 * Screenshots for design rounds and PRs (#1246): the German, light-mode shot of a seeded page at desktop and phone
 * width, from a server that is already running (`npm run shots:server -- prod --port <n>`, #932). Captures only: it never
 * starts or stops a server.
 *
 *   npm run shots -- local --port 3102                         # /tasks?seed=local -> local-1280.png, local-390.png
 *   npm run shots -- /tasks/seed-open-2 --tab subtasks --port 3102
 *   npm run shots -- dayclose demo --focus --out /tmp/kd-1246 --port 3102
 *
 * target    a seed word (`local`, `dayclose`, `demo`, ...) is `/tasks?seed=<word>`; a string starting with `/` is a route
 *           used as given. A route without `seed` gets `seed=local` (`--no-seed` leaves it alone, e.g. `/welcome`).
 * --port n  or `PORT` in the environment; `--base <url>` instead of a port.
 * --out d   default `/tmp/kd-shots-<worktree dir>/`, space-free (a path with a space breaks `gh --attach`); the same
 *           target overwrites its files.
 * --widths  default `1280,390`; --full takes the full page instead of the viewport.
 * --focus   adds `focus=1` (seeds switch the Fokus overlay off); --variant <key> adds `variant=<key>` (prototype switcher);
 *           --tab <value> opens a task-sheet tab (`notes`, `subtasks`) once the sheet is there (it applies to every target of the run).
 * The options that change the picture (--variant, --tab, --focus) are in the file name: `local-vA-1280.png`.
 * Fixed: locale de-DE, light, animations and caret off, the seed reload and `networkidle` awaited, `/` requested first
 * so a cold server is warm before the first shot. stdout is one absolute path per shot; errors go to stderr, exit 1.
 */
import { mkdirSync, readFileSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const USAGE = 'usage: shots <seed|/route>... (--port <1024-65535> | --base <url>) [--out <dir>] [--widths 1280,390] [--focus] [--variant <key>] [--tab <value>] [--full] [--no-seed]'
const HEIGHTS = { 390: 844, 1280: 800 }

/** `/tmp/kd-shots-<worktree dir name>`: space-free, one place per worktree. */
export function defaultOutDir() {
  return `/tmp/kd-shots-${basename(root).replace(/[^\w.-]+/g, '-')}`
}

/** argv (without node and script) -> options; throws an error ending in the usage line on anything else. */
export function parseArgs(argv, env = process.env) {
  const fail = (message) => new Error(`${message}. ${USAGE}`)
  const o = { targets: [], base: undefined, out: defaultOutDir(), widths: [1280, 390], focus: false, full: false, noSeed: false, variant: undefined, tab: undefined }
  let port = env.PORT
  let base
  const value = (i, flag) => {
    const v = argv[i + 1]
    if (v === undefined || v.startsWith('--')) throw fail(`${flag} needs a value`)
    return v
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--port') port = value(i++, a)
    else if (a === '--base') base = value(i++, a)
    else if (a === '--out') o.out = value(i++, a)
    else if (a === '--widths') o.widths = value(i++, a).split(',').map((w) => (/^\d+$/.test(w) ? Number(w) : NaN))
    else if (a === '--variant') o.variant = value(i++, a)
    else if (a === '--tab') o.tab = value(i++, a)
    else if (a === '--focus') o.focus = true
    else if (a === '--full') o.full = true
    else if (a === '--no-seed') o.noSeed = true
    else if (a.startsWith('--')) throw fail(`unknown flag ${a}`)
    else o.targets.push(a)
  }
  if (!o.targets.length) throw fail('no target')
  if (o.widths.some((w) => !(w >= 200 && w <= 4000))) throw fail('--widths must be numbers from 200 to 4000')
  if (/\s/.test(o.out)) throw fail(`--out must not contain a space (gh --attach does not match it): ${o.out}`)
  if (base !== undefined) {
    try {
      o.base = new URL(base).origin
    } catch {
      throw fail(`--base is not a URL: ${base}`)
    }
  } else {
    if (port === undefined) throw fail('--port <n> (or --base <url>) is required')
    if (!/^\d+$/.test(port) || Number(port) < 1024 || Number(port) > 65535) throw fail(`port must be a number from 1024 to 65535, got "${port}"`)
    o.base = `http://localhost:${port}`
  }
  return o
}

/**
 * A target -> the path and query to open; a seed word is the board with that seed.
 * @param {string} target
 * @param {{ focus?: boolean, noSeed?: boolean, variant?: string }} [options]
 */
export function targetUrl(target, { focus = false, noSeed = false, variant } = {}) {
  let url
  if (/^[a-z][a-z0-9-]*$/.test(target)) url = `/tasks?seed=${target}`
  else if (target.startsWith('/')) url = target
  else throw new Error(`target "${target}" is neither a seed mode word (local, dayclose, demo, ...) nor a route starting with /. ${USAGE}`)
  const add = (part) => (url += `${url.includes('?') ? '&' : '?'}${part}`)
  if (!noSeed && !/[?&]seed=/.test(url)) add('seed=local')
  if (focus) add('focus=1')
  if (variant) add(`variant=${encodeURIComponent(variant)}`)
  return url
}

/**
 * A target -> a file stem: `/tasks/seed-open-2?seed=local` -> `tasks-seed-open-2`, `/statistics?seed=demo` -> `statistics-demo`.
 * The options that change the picture are part of the stem, so `--variant A` and `--variant B` never overwrite each other.
 * @param {string} target
 * @param {{ focus?: boolean, variant?: string, tab?: string }} [options]
 */
export function slugOf(target, { focus = false, variant, tab } = {}) {
  const extras = [variant && `v${variant}`, tab && `tab-${tab}`, focus && 'focus'].filter(Boolean).map((e) => e.replace(/[^\w.-]+/g, '-'))
  if (!target.startsWith('/')) return [target, ...extras].join('-')
  const [path, query = ''] = target.split('?')
  const seed = /(?:^|&)seed=([\w-]+)/.exec(query)?.[1]
  const stem = path.replace(/^\/+|\/+$/g, '').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'root'
  return [seed && seed !== 'local' ? `${stem}-${seed}` : stem, ...extras].join('-')
}

export function viewportOf(width) {
  return { width, height: HEIGHTS[width] ?? (width < 600 ? 844 : 800) }
}

/** The seed modes of `lib/seedScenarios.ts` (`SEED_MODES`) from its source text, plus the sandbox mode the plugin handles itself. */
export function seedModesOf(source) {
  const list = /SEED_MODES\s*=\s*\[([^\]]*)\]/.exec(source)?.[1] ?? ''
  return [...list.matchAll(/'([\w-]+)'/g)].map((m) => m[1]).concat('notion-sandbox')
}

/** The `seed` of a built URL when it names no known mode (an unknown one is dropped by the app, the shot would be unseeded). */
export function unknownSeed(url, modes) {
  const seed = new URLSearchParams(url.split('?')[1] ?? '').get('seed')
  return seed && !modes.includes(seed) ? seed : undefined
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Request `/` until the server answers (a cold server needs a moment); an unreachable one fails with the hint. */
async function warm(base) {
  let lastError
  for (let i = 0; i < 20; i++) {
    try {
      const response = await fetch(`${base}/`, { signal: AbortSignal.timeout(30000) })
      if (response.status < 500) return
      lastError = new Error(`HTTP ${response.status}`)
    } catch (error) {
      lastError = error
      if (error?.cause?.code === 'ECONNREFUSED') break
    }
    await sleep(500)
  }
  const port = new URL(base).port || '<port>'
  throw new Error(`no server answers at ${base} (${lastError?.cause?.code ?? lastError?.message}). Start one in the background: npm run shots:server -- prod --port ${port}`)
}

const ANIMATIONS_OFF = '*{animation:none!important;transition:none!important;caret-color:transparent!important}'

/** Tab values of the open task sheet: Reka's trigger id ends in `-trigger-<value>`. */
async function sheetTabs(page) {
  return page.$$eval('[data-testid="task-detail-tabs"] [role="tab"]', (els) =>
    els.map((el) => ({ value: el.getAttribute('data-value') ?? /-trigger-(.+)$/.exec(el.id)?.[1] ?? '', id: el.id })),
  )
}

async function capture(browser, opts, target, width) {
  const context = await browser.newContext({ viewport: viewportOf(width), locale: 'de-DE', colorScheme: 'light', deviceScaleFactor: 1 })
  try {
    const page = await context.newPage()
    await page.goto(opts.base + targetUrl(target, opts))
    // The seed writes localStorage, drops its query and reloads: wait for the clean URL, then the app
    if (!opts.noSeed) {
      await page.waitForURL((u) => !u.searchParams.has('seed'), { timeout: 30000 }).catch(() => {
        throw new Error(`the seed of ${target} was not applied (the URL still has it): is the server a shots:server build, with the stub on?`)
      })
    }
    // A page that polls never goes idle: settle for a moment instead of failing the shot
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => page.waitForTimeout(1000))
    await page.evaluate(() => document.fonts.ready)
    await page.addStyleTag({ content: ANIMATIONS_OFF })
    if (opts.tab) {
      await page.waitForSelector('[data-testid="task-detail-tabs"]', { timeout: 20000 }).catch(() => {
        throw new Error(`--tab ${opts.tab}: no task sheet on ${target} (no [data-testid="task-detail-tabs"]); open a task route such as /tasks/seed-open-2`)
      })
      const tabs = await sheetTabs(page)
      const hit = tabs.find((t) => t.value === opts.tab)
      if (!hit) throw new Error(`--tab ${opts.tab}: the sheet has the tabs ${tabs.map((t) => t.value).join(', ') || '(none)'}`)
      await page.locator(`[id="${hit.id}"]`).click()
    }
    await page.waitForTimeout(400)
    const file = resolve(opts.out, `${slugOf(target, opts)}-${width}.png`)
    await page.screenshot({ path: file, fullPage: opts.full })
    return file
  } finally {
    await context.close()
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  const modes = seedModesOf(readFileSync(resolve(root, 'lib/seedScenarios.ts'), 'utf8'))
  for (const target of opts.targets) {
    const bad = unknownSeed(targetUrl(target, opts), modes)
    if (bad) throw new Error(`unknown seed mode "${bad}" in ${target}; the modes are ${modes.join(', ')}`)
  }
  await warm(opts.base)
  mkdirSync(opts.out, { recursive: true })
  const { chromium } = await import('playwright')
  const browser = await chromium.launch()
  try {
    for (const target of opts.targets) for (const width of opts.widths) console.log(await capture(browser, opts, target, width))
  } finally {
    await browser.close()
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`[shots] ${error.message}`)
    process.exit(1)
  })
}
