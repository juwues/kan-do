// @vitest-environment node
/** Argument parsing, target-to-URL and output naming of `scripts/shots.mjs` (#1246). */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { defaultOutDir, parseArgs, seedModesOf, slugOf, targetUrl, unknownSeed, viewportOf } from '../../scripts/shots.mjs'

const BASE = ['--port', '3104']

describe('parseArgs', () => {
  it('takes targets, a port and the defaults', () => {
    const o = parseArgs(['local', '/statistics', ...BASE], {})
    expect(o.targets).toEqual(['local', '/statistics'])
    expect(o.base).toBe('http://localhost:3104')
    expect(o.widths).toEqual([1280, 390])
    expect(o.focus).toBe(false)
    expect(o.tab).toBeUndefined()
    expect(o.out).toBe(defaultOutDir())
  })
  it('reads PORT from the environment and lets --base win', () => {
    expect(parseArgs(['local'], { PORT: '3105' }).base).toBe('http://localhost:3105')
    expect(parseArgs(['local', '--base', 'https://example.test/', ...BASE], {}).base).toBe('https://example.test')
  })
  it('reads the options', () => {
    const o = parseArgs(['demo', '--widths', '1280', '--tab', 'notes', '--focus', '--variant', '2A', '--full', '--no-seed', '--out', '/tmp/kd-x', ...BASE], {})
    expect(o).toMatchObject({ widths: [1280], tab: 'notes', focus: true, variant: '2A', full: true, noSeed: true, out: '/tmp/kd-x' })
  })
  it.each([
    [[...BASE], 'no target'],
    [['local'], 'no port'],
    [['local', '--port', '80'], 'port below 1024'],
    [['local', '--port', '70000'], 'port above 65535'],
    [['local', '--port', 'abc'], 'port not a number'],
    [['local', ...BASE, '--out', '/tmp/with space'], 'out with a space'],
    [['local', ...BASE, '--bogus'], 'unknown flag'],
    [['local', ...BASE, '--widths', '1280,abc'], 'widths not numbers'],
    [['local', ...BASE, '--widths', '10'], 'width too small'],
    [['local', ...BASE, '--tab'], 'flag without value'],
    [['local', '--base', 'not a url'], 'bad base'],
  ])('rejects %j (%s) with the usage line', (argv) => {
    expect(() => parseArgs(argv as string[], {})).toThrow(/usage: shots/)
  })
})

describe('targetUrl', () => {
  const none = { focus: false, noSeed: false }
  it('turns a seed word into the board with that seed', () => {
    expect(targetUrl('dayclose', none)).toBe('/tasks?seed=dayclose')
    expect(targetUrl('local', none)).toBe('/tasks?seed=local')
  })
  it('adds seed=local to a route without a seed', () => {
    expect(targetUrl('/tasks/seed-open-2', none)).toBe('/tasks/seed-open-2?seed=local')
    expect(targetUrl('/all?x=1', none)).toBe('/all?x=1&seed=local')
  })
  it('keeps a route that has its own seed, and honours --no-seed', () => {
    expect(targetUrl('/statistics?seed=demo', none)).toBe('/statistics?seed=demo')
    expect(targetUrl('/welcome', { ...none, noSeed: true })).toBe('/welcome')
  })
  it('adds focus and variant to the URL', () => {
    expect(targetUrl('local', { ...none, focus: true, variant: '2A' })).toBe('/tasks?seed=local&focus=1&variant=2A')
  })
  it('rejects a target that is neither a seed word nor a route', () => {
    expect(() => targetUrl('Tasks page', none)).toThrow(/seed mode|route/)
    expect(() => targetUrl('https://x.test/tasks', none)).toThrow(/route/)
  })
})

describe('slugOf and viewportOf', () => {
  it('makes a space-free file stem from the target', () => {
    expect(slugOf('local')).toBe('local')
    expect(slugOf('/tasks/seed-open-2?seed=local')).toBe('tasks-seed-open-2')
    expect(slugOf('/statistics?seed=demo')).toBe('statistics-demo')
    expect(slugOf('/')).toBe('root')
    expect(slugOf('/a b/ü?x=1')).not.toMatch(/\s/)
  })
  it('puts variant, tab and focus into the stem, so options never overwrite each other', () => {
    expect(slugOf('local', { variant: 'A' })).toBe('local-vA')
    expect(slugOf('local', { variant: 'B' })).not.toBe(slugOf('local', { variant: 'A' }))
    expect(slugOf('/tasks/seed-open-2', { tab: 'notes', focus: true })).toBe('tasks-seed-open-2-tab-notes-focus')
    expect(slugOf('local', { variant: 'a b/c' })).not.toMatch(/[\s/]/)
  })
  it('gives phone and desktop their heights', () => {
    expect(viewportOf(1280)).toEqual({ width: 1280, height: 800 })
    expect(viewportOf(390)).toEqual({ width: 390, height: 844 })
    expect(viewportOf(768).width).toBe(768)
  })
})

describe('seed modes', () => {
  const modes = seedModesOf(readFileSync('lib/seedScenarios.ts', 'utf8'))
  it('reads SEED_MODES from the source, plus the sandbox mode', () => {
    expect(modes).toEqual(expect.arrayContaining(['local', 'dayclose', 'demo', 'clear', 'notion-sandbox']))
  })
  it('flags an unknown seed in a built URL, never a known one or none', () => {
    expect(unknownSeed('/tasks?seed=nonsense', modes)).toBe('nonsense')
    expect(unknownSeed('/tasks?seed=dayclose&focus=1', modes)).toBeUndefined()
    expect(unknownSeed('/welcome', modes)).toBeUndefined()
  })
})
