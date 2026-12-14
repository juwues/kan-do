/**
 * The `test` every E2E spec imports (#1241; ESLint refuses `@playwright/test` in a spec). Without `E2E_COVERAGE=1` it is
 * Playwright's own `test`, unchanged. With it, every page of every context a test opens (the `page` fixture's context
 * and a spec's own `browser.newContext()`, popups included) records Chromium's V8 block coverage across navigations;
 * when the test ends (or a page or context closes earlier) the executed ranges are mapped through the build's hidden
 * source maps to repo `file:line` and unioned per spec. Each worker writes one part file into `E2E_COVERAGE_DIR`
 * (default `tests/e2e/coverage-parts/`); `node scripts/e2e-coverage.mjs merge` joins them into the record the
 * pre-merge gate reads (`scripts/e2e-coverage.mjs` header).
 */
import { execFileSync } from 'node:child_process'
import { basename, join, resolve } from 'node:path'
import { test as base, type Browser, type BrowserContext, type Page } from '@playwright/test'
import { type chunkIndex, CoverageRecorder, executedFlags, executedLines, loadChunkIndex, normalizeSource, writeJsonAtomic } from '../../../scripts/e2e-coverage.mjs'

export * from '@playwright/test'

const ROOT = resolve(import.meta.dirname, '../../..')
const enabled = process.env.E2E_COVERAGE === '1'

type ChunkIndex = ReturnType<typeof chunkIndex>
type Entry = Awaited<ReturnType<Page['coverage']['stopJSCoverage']>>[number]

/** Per worker: the source-map index of each chunk URL (fetched once) and what the current test recorded. */
class WorkerCoverage {
  readonly recorder: CoverageRecorder
  private readonly chunks = new Map<string, Promise<ChunkIndex | null>>()
  private readonly attached = new WeakSet<BrowserContext>()
  /** pages that record for the current test */
  private pages = new Set<Page>()
  private lines = new Map<string, { run: Set<number>, load: Set<number> }>()
  private failed = false
  /** chunks with a source map and chunks the server has none for (HTTP 404), over the worker's life */
  private mapped = 0
  private unmapped = 0

  constructor(recorder: CoverageRecorder) {
    this.recorder = recorder
  }

  /** Wraps `browser.newContext`, so the `context` fixture and a spec's own contexts record alike. */
  patch(browser: Browser) {
    const newContext = browser.newContext.bind(browser)
    browser.newContext = async (...args: Parameters<Browser['newContext']>) => {
      const context = await newContext(...args)
      this.attach(context)
      return context
    }
  }

  private attach(context: BrowserContext) {
    if (this.attached.has(context)) return
    this.attached.add(context)
    context.on('page', page => void this.start(page))
    const close = context.close.bind(context)
    context.close = async (...args: Parameters<BrowserContext['close']>) => {
      await Promise.all(context.pages().map(page => this.collect(page)))
      return close(...args)
    }
  }

  private async start(page: Page) {
    this.pages.add(page)
    const close = page.close.bind(page)
    page.close = async (...args: Parameters<Page['close']>) => {
      await this.collect(page)
      return close(...args)
    }
    try {
      await page.coverage.startJSCoverage({ resetOnNavigation: false })
    } catch {
      // the page closed or crashed before coverage started
      this.failed = true
      this.pages.delete(page)
    }
  }

  /**
   * Stops the page's coverage and maps it. Recording never fails a test: a page the app closed itself, a map that could
   * not be fetched or read, any mapping error mark the spec partial instead.
   */
  private async collect(page: Page) {
    if (!this.pages.delete(page)) return
    try {
      const entries: Entry[] = await page.coverage.stopJSCoverage()
      for (const entry of entries) {
        if (!/\/_nuxt\/[^?#]+\.m?js(?:[?#]|$)/.test(entry.url) || !entry.source) continue
        const index = await this.index(entry.url, entry.source)
        if (index) executedLines(index, executedFlags(entry.source.length, entry.functions), this.lines)
      }
    } catch {
      this.failed = true
    }
  }

  /** The chunk's index, fetched once per worker; a failed load is not cached, so a later test tries the chunk again. */
  private index(url: string, source: string): Promise<ChunkIndex | null> {
    let found = this.chunks.get(url)
    if (!found) {
      found = loadChunkIndex(url, source, { fetch, normalize: (path: string) => normalizeSource(path, ROOT) }).then((loaded) => {
        if (loaded.error) {
          this.chunks.delete(url)
          this.failed = true
          return null
        }
        // a chunk of bundler runtime only (`import"#entry"`, the CommonJS interop helper) has no map: nothing of the repo in it
        if (!loaded.mapped) this.unmapped++
        if (loaded.index) {
          this.mapped++
          for (const file of loaded.index.files) this.recorder.bundled.add(file)
        }
        return loaded.index
      })
      this.chunks.set(url, found)
    }
    return found
  }

  /** Ends the test: reads the pages still open and adds the lines to the spec; the per-test state is reset whatever happens. */
  async finish(spec: string, skipped: boolean) {
    try {
      await Promise.all([...this.pages].map(page => this.collect(page)))
      if (!skipped) {
        this.recorder.add(spec, this.lines)
        if (this.failed) this.recorder.partial.add(spec)
      }
    } finally {
      this.pages = new Set()
      this.lines = new Map()
      this.failed = false
    }
    // the server answered "no map" for chunks and had none at all: a build without E2E_COVERAGE=1 would record nothing
    if (this.unmapped > 0 && this.mapped === 0) {
      throw new Error('E2E_COVERAGE=1, but no app chunk has a source map: the server must be a build made with E2E_COVERAGE=1 (scripts/e2e-server.mjs passes it to the build); a reused server or a BASE_URL built without it records nothing.')
    }
  }
}

function headCommit(): string {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA
  return execFileSync('git', ['-C', ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
}

const coverageTest = base.extend<{ _e2eCoverage: undefined }, { _e2eCoverageWorker: WorkerCoverage }>({
  _e2eCoverageWorker: [async ({ browser }, use, workerInfo) => {
    const shard = workerInfo.config.shard
    const coverage = new WorkerCoverage(new CoverageRecorder({ commit: headCommit(), shard: shard ? { current: shard.current, total: shard.total } : null }))
    coverage.patch(browser)
    await use(coverage)
    const dir = process.env.E2E_COVERAGE_DIR || join(ROOT, 'tests/e2e/coverage-parts')
    const name = `part-${shard ? shard.current : 0}-w${workerInfo.workerIndex}-${process.pid}.json`
    writeJsonAtomic(join(dir, name), coverage.recorder.toPart())
  }, { scope: 'worker', auto: true }],
  _e2eCoverage: [async ({ _e2eCoverageWorker }, use, testInfo) => {
    await use(undefined)
    await _e2eCoverageWorker.finish(basename(testInfo.file).replace(/\.spec\.ts$/, ''), testInfo.status === 'skipped')
  }, { auto: true }],
})

/** Playwright's `test`, plus the coverage recording when `E2E_COVERAGE=1` (header). */
export const test: typeof base = enabled ? (coverageTest as unknown as typeof base) : base
