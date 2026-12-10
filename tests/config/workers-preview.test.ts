// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { shouldShipDevPages } from '../../lib/devPages'
import { MAX_NAME, SUBDOMAIN, WORKER, branchKind, isNotFound, previewBuildEnv, previewName, previewUrl } from '../../scripts/workers-preview.mjs'

// ADR 021 "Prototype previews": `proto/*` branches get a gated Worker Preview, other branches no Workers Builds build.
// A preview only reaches Cloudflare on a real push, so its config and its name rules are pinned here.

const root = resolve(__dirname, '../..')
const read = (relative: string) => readFileSync(resolve(root, relative), 'utf8')
const wrangler = () => JSON.parse(read('wrangler.jsonc').replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1'))

describe('Worker Previews config', () => {
  it('a preview keeps the gate on and the feedback relay in dry-run, and has a workers.dev URL', () => {
    const config = wrangler()
    expect(config.previews.vars).toEqual({ GATE: 'on', FEEDBACK_RELAY: 'dry-run' })
    // wrangler 4.156 shows a Worker Preview no URL ("no active URLs") unless preview_urls is on
    expect(config.preview_urls).toBe(true)
    expect(config.workers_dev).toBe(true)
    expect(config.vars).not.toHaveProperty('FEEDBACK_RELAY')
  })

  it('the script targets the Worker of wrangler.jsonc and its workers.dev subdomain (ADR 021)', () => {
    expect(wrangler().name).toBe(WORKER)
    expect(read('docs/adr/021-public-web-instance-on-cloudflare-workers.md')).toContain(`https://${WORKER}.${SUBDOMAIN}.workers.dev`)
  })
})

describe('branchKind (#946: prod follows releases, main goes to the dev instance)', () => {
  it.each([
    ['production', 'production'],
    ['main', 'skip'],
    ['proto/812-quick-add', 'preview'],
    ['feat/812-quick-add', 'skip'],
    ['jaylouiz/feat-812-x', 'skip'],
    ['dev', 'skip'],
  ])('%s -> %s', (branch, kind) => {
    expect(branchKind(branch)).toBe(kind)
  })
})

describe('previewName', () => {
  const label = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/

  it('turns a proto branch into a DNS-safe name and URL', () => {
    expect(previewName('proto/725-onboarding-concept')).toBe('proto-725-onboarding-concept')
    expect(previewUrl('proto/725-onboarding-concept')).toBe('https://proto-725-onboarding-concept-kando.julius-wuestefeld.workers.dev')
    expect(previewName('Proto/12_Ä--x/')).toBe('proto-12-x')
    expect(previewName('812-x')).toBe('p-812-x')
  })

  it('fits `<name>-kando` into one 63-character DNS label; a cut name keeps a hash of the full branch', () => {
    const a = `proto/900-${'a'.repeat(80)}`
    const b = `proto/900-${'a'.repeat(79)}b`
    expect(previewName(a)).toMatch(label)
    expect(previewName(a).length).toBeLessThanOrEqual(MAX_NAME)
    expect(`${previewName(a)}-${WORKER}`.length).toBeLessThanOrEqual(63)
    expect(previewName(a)).not.toBe(previewName(b))
    expect(previewName(`proto/900-${'a'.repeat(MAX_NAME - 10)}`)).toBe(`proto-900-${'a'.repeat(MAX_NAME - 10)}`)
  })
})

describe('isNotFound', () => {
  it('reads an already deleted preview as done; an auth failure or a missing Worker not', () => {
    expect(isNotFound('✘ [ERROR] A request to the Cloudflare API failed. Preview not found [code: 10025]')).toBe(true)
    expect(isNotFound('✘ [ERROR] You are not authenticated. Please run `wrangler login`.')).toBe(false)
    expect(isNotFound('✘ [ERROR] Worker not found [code: 10007]')).toBe(false)
  })
})

// #1158: a prototype of a dev-only surface (the /ui catalog) needs it in its hosted preview; no other build gets the pages.
describe('previewBuildEnv', () => {
  const build = (branch: string | undefined) => ({ NODE_ENV: 'production', ...previewBuildEnv(branch, { NODE_ENV: 'production' }) })

  it('a proto/* preview build ships the dev-only pages, and nothing of the dev instance', () => {
    const env = previewBuildEnv('proto/1151-catalog-shell', { PATH: '/bin' })
    expect(env).toEqual({ PATH: '/bin', KANDO_UI_CATALOG: '1' })
    expect(env).not.toHaveProperty('KANDO_DEV_INSTANCE')
    expect(env).not.toHaveProperty('KANDO_COPY_EDITOR')
    expect(shouldShipDevPages(build('proto/1151-catalog-shell'))).toBe(true)
  })

  it.each(['production', 'main', 'feat/812-quick-add', 'dev', undefined, ''])('the %s build keeps dropping them', (branch) => {
    const input = { PATH: '/bin' }
    expect(previewBuildEnv(branch, input)).toBe(input)
    expect(shouldShipDevPages(build(branch))).toBe(false)
  })

  it('does not change the env it is given', () => {
    const input = { PATH: '/bin' }
    previewBuildEnv('proto/1-x', input)
    expect(input).toEqual({ PATH: '/bin' })
  })
})

describe('workers-preview.mjs build (the wiring, with a stand-in for npm)', () => {
  const fakeBin = mkdtempSync(join(tmpdir(), 'kd-1158-'))
  writeFileSync(join(fakeBin, 'npm'), '#!/bin/sh\necho "built UI=$KANDO_UI_CATALOG DEV=$KANDO_DEV_INSTANCE"\n')
  chmodSync(join(fakeBin, 'npm'), 0o755)
  afterAll(() => rmSync(fakeBin, { recursive: true, force: true }))
  const build = (branch?: string) => {
    const env: Record<string, string | undefined> = { ...process.env, PATH: `${fakeBin}${delimiter}${process.env.PATH}`, KANDO_UI_CATALOG: undefined, KANDO_DEV_INSTANCE: undefined, WORKERS_CI_BRANCH: branch }
    const result = spawnSync('node', [resolve(root, 'scripts/workers-preview.mjs'), 'build'], { env: env as NodeJS.ProcessEnv, encoding: 'utf8' })
    expect(result.status).toBe(0)
    return result.stdout.trim()
  }

  it('hands the flag to the build of a proto/* branch only', () => {
    expect(build('proto/1151-catalog-shell')).toBe('built UI=1 DEV=')
    expect(build('production')).toBe('built UI= DEV=')
    expect(build(undefined)).toBe('built UI= DEV=')
    expect(build('main')).toMatch(/^workers-preview: branch main is neither production nor proto\/\*: no build/)
  })
})
