#!/usr/bin/env node
/**
 * Workers Builds branch handling and Worker Previews of design prototypes (ADR 021 "Prototype previews").
 *
 * Two Workers build from this repository through Workers Builds (#946, ADR 021 "Pipeline"):
 * - `kando` (production): its production branch is `production`, which only `scripts/web-deploy.mjs` moves, to a
 *   released tag. Of the other branches only `proto/*` (design-round prototypes) builds, as a Worker Preview; `main` and
 *   every PR branch are a no-op: kan-do pushes 200+ PR branches a month, and Workers Free has one concurrent build.
 * - `kando-dev` (the dev instance, `wrangler.jsonc` `env.dev`): builds and deploys `main` only, with the dev tools in.
 *
 *   node scripts/workers-preview.mjs build            `npm run build:cloudflare` (`kando`): builds unless Workers Builds
 *                                                     builds a branch that is neither `production` nor `proto/*` (no-op, exit 0);
 *                                                     a `proto/*` build also ships `/ui` and `/error-test` (`previewBuildEnv`, #1158)
 *   node scripts/workers-preview.mjs build-dev        `npm run build:cloudflare:dev` (`kando-dev`): builds `main` with
 *                                                     `KANDO_DEV_INSTANCE=1`; any other Workers Builds branch is a no-op
 *   node scripts/workers-preview.mjs preview          the dashboard's preview command (`npm run preview:cloudflare`):
 *                                                     `wrangler preview` under the name of `previewName`, `proto/*` only
 *   node scripts/workers-preview.mjs url <branch>     the preview URL of a branch (agent-workflow's design rounds)
 *   node scripts/workers-preview.mjs delete <branch>  `wrangler preview delete` (needs `wrangler login` or CLOUDFLARE_API_TOKEN);
 *                                                     a preview that does not exist counts as deleted
 *
 * The preview name is set here, not left to Cloudflare's branch handling: it must be a DNS label together with the Worker
 * name (`<name>-kando` at most 63 characters), and agents must be able to compute the URL without asking Cloudflare.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const WORKER = 'kando'
export const SUBDOMAIN = 'julius-wuestefeld'
/** A DNS label holds 63 characters; the preview host's first label is `<name>-<worker>`. */
export const MAX_NAME = 63 - WORKER.length - 1

/** The production branch of the `kando` Worker: a released tag's commit (`scripts/web-deploy.mjs`), never `main`. */
export const PRODUCTION_BRANCH = 'production'
/** The branch the dev instance `kando-dev` tracks. */
export const DEV_BRANCH = 'main'

/** What the `kando` Worker's Workers Builds does with a branch: `production`, `preview` (proto/*), `skip` (anything else, `main` included). */
export function branchKind(branch) {
  if (branch === PRODUCTION_BRANCH) return 'production'
  if (branch.startsWith('proto/')) return 'preview'
  return 'skip'
}

/**
 * The preview name of a branch: lowercase letters, digits and single dashes, starting with a letter, at most MAX_NAME
 * long. `proto/812-quick-add` becomes `proto-812-quick-add`. A longer name is cut and gets a short hash of the full branch
 * name, so two long branches with the same start still get two previews.
 */
export function previewName(branch) {
  let name = branch.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  if (!/^[a-z]/.test(name)) name = `p-${name}`.replace(/-+$/, '')
  if (name.length <= MAX_NAME) return name
  const hash = createHash('sha1').update(branch).digest('hex').slice(0, 6)
  return `${name.slice(0, MAX_NAME - hash.length - 1).replace(/-+$/, '')}-${hash}`
}

/**
 * The environment of the `kando` build for a Workers Builds branch (#1158): a `proto/*` preview ships the dev-only pages
 * (`/ui`, `/error-test`; `lib/devPages.ts`), so a design round on them has a hosted link. They sit behind the preview's
 * gate like the rest of it, and the copy editor and `?seed=` stay out (`KANDO_DEV_INSTANCE` is the dev instance's alone).
 * Every other branch, an unset one included (a manual `npm run deploy`), gets `env` back unchanged.
 */
export function previewBuildEnv(branch, env) {
  if (!branch || branchKind(branch) !== 'preview') return env
  return { ...env, KANDO_UI_CATALOG: '1' }
}

/** Does wrangler's output say the preview does not exist? */
export function isNotFound(output) {
  return /\[code: 10025\]|preview[^\n]*(not found|does not exist)/i.test(output)
}

export function previewUrl(branch) {
  return `https://${previewName(branch)}-${WORKER}.${SUBDOMAIN}.workers.dev`
}

function currentBranch() {
  if (process.env.WORKERS_CI_BRANCH) return process.env.WORKERS_CI_BRANCH
  return execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8' }).trim()
}

function run(command, args, root, env = process.env) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', env })
  process.exit(result.status ?? 1)
}

function main() {
  const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '..')
  const [command, arg] = process.argv.slice(2)
  const say = message => console.log(`workers-preview: ${message}`)
  switch (command) {
    case 'build': {
      const ciBranch = process.env.WORKERS_CI_BRANCH
      if (ciBranch && branchKind(ciBranch) === 'skip') {
        say(`branch ${ciBranch} is neither ${PRODUCTION_BRANCH} nor proto/*: no build, no preview`)
        return
      }
      return run('npm', ['run', 'build:cloudflare:run'], root, previewBuildEnv(ciBranch, process.env))
    }
    case 'build-dev': {
      const ciBranch = process.env.WORKERS_CI_BRANCH
      if (ciBranch && ciBranch !== DEV_BRANCH) {
        say(`branch ${ciBranch} is not ${DEV_BRANCH}: the dev instance builds nothing`)
        return
      }
      return run('npm', ['run', 'build:cloudflare:run'], root, { ...process.env, KANDO_DEV_INSTANCE: '1' })
    }
    case 'preview': {
      const branch = currentBranch()
      const kind = branchKind(branch)
      if (kind === 'production') {
        console.error(`workers-preview: ${PRODUCTION_BRANCH} deploys with \`wrangler deploy\`, never as a preview`)
        process.exit(1)
      }
      if (kind === 'skip') {
        say(`branch ${branch} is not proto/*: no preview`)
        return
      }
      say(`preview ${previewName(branch)} at ${previewUrl(branch)}`)
      return run('npx', ['wrangler', 'preview', '--name', previewName(branch), '-c', 'wrangler.jsonc'], root)
    }
    case 'url':
      if (!arg) break
      console.log(previewUrl(arg))
      return
    case 'delete': {
      if (!arg) break
      const args = ['wrangler', 'preview', 'delete', '--name', previewName(arg), '--skip-confirmation', '-c', 'wrangler.jsonc']
      const result = spawnSync('npx', args, { cwd: root, encoding: 'utf8' })
      const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
      if (result.status === 0) return say(`deleted the preview ${previewName(arg)}`)
      // Idempotent: the cleanup hook and agent-workflow's sweep may both try; 10025 is Cloudflare's "not found".
      if (isNotFound(output)) return say(`no preview ${previewName(arg)} (already deleted)`)
      process.stderr.write(output)
      process.exit(result.status ?? 1)
    }
  }
  console.error('usage: workers-preview.mjs build | build-dev | preview | url <branch> | delete <branch>')
  process.exit(64)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
