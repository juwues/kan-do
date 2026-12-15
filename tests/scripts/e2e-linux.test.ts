// @vitest-environment node
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  containerName, dockerArgs, imageTag, installedPlaywright, localPort, parseArgs, preflight, runnerExit, stopColima, UNAVAILABLE_EXIT,
} from '../../scripts/e2e-linux.mjs'

// The Linux E2E runner (#1242): image, arguments and the runtime preflight. A fake `run` stands for docker and colima;
// each entry is the answer to `<cmd> <args...>`, anything unlisted succeeds.
const root = resolve(__dirname, '../..')
const IMAGE = 'mcr.microsoft.com/playwright:v1.0.0-noble'

const fakeRun = (failing: string[] = [], outputs: Record<string, string> = {}) => {
  const calls: string[] = []
  const state = { colimaUp: !failing.includes('docker info') }
  const run = (cmd: string, args: string[]) => {
    const call = [cmd, ...args].join(' ')
    calls.push(call)
    if (call === 'colima start' && !failing.includes('colima start')) state.colimaUp = true
    if (call === 'docker info') return { ok: state.colimaUp && !failing.includes('docker info after start') }
    return { ok: !failing.includes(call), out: outputs[call] ?? '' }
  }
  return { run, calls }
}
const check = (o: { failing?: string[], noPull?: boolean, noStart?: boolean, root?: string, home?: string }) => {
  const fake = fakeRun(o.failing)
  const result = preflight({ root: o.root ?? '/Users/me/dev/kan-do', home: o.home ?? '/Users/me', image: IMAGE, noPull: o.noPull ?? false, noStart: o.noStart ?? false, run: fake.run })
  return { result, calls: fake.calls }
}

describe('e2e-linux image and arguments', () => {
  it('uses the CI image tag of the installed Playwright version, the one ci.yml names', () => {
    const version = installedPlaywright(root)
    expect(imageTag(version)).toBe(`mcr.microsoft.com/playwright:v${version}-noble`)
    expect(readFileSync(resolve(root, '.github/workflows/ci.yml'), 'utf8')).toContain(`image: ${imageTag(version)}`)
  })

  it('takes its own flags out of the Playwright arguments', () => {
    expect(parseArgs(['--no-pull', 'tests/e2e/a.spec.ts', '--no-start', '-g', 'x'])).toEqual({ noPull: true, noStart: true, playwright: ['tests/e2e/a.spec.ts', '-g', 'x'] })
    expect(parseArgs(['tests/e2e/a.spec.ts'])).toEqual({ noPull: false, noStart: false, playwright: ['tests/e2e/a.spec.ts'] })
  })

  it('runs the container like CI, against localhost inside it, with its own artifact folder and name', () => {
    const args = dockerArgs({ root: '/Users/me/kan-do', image: IMAGE, port: 3300, playwright: ['tests/e2e/a.spec.ts'], env: { MOTION_GUARD_THROTTLE: '8', HOME: '/x', E2E_NOTION_STUB: '' } })
    expect(args.slice(0, 5)).toEqual(['run', '--rm', '--ipc=host', '--name', containerName(3300)])
    expect(args).toEqual(expect.arrayContaining(['-v', '/Users/me/kan-do:/Users/me/kan-do', '-w', '/Users/me/kan-do']))
    expect(args).toEqual(expect.arrayContaining(['CI=1', 'BASE_URL=http://localhost:3300', 'PORT=3300-linux', 'MOTION_GUARD_THROTTLE=8']))
    expect(args.join(' ')).not.toContain('HOME=')
    expect(args.join(' ')).not.toContain('E2E_NOTION_STUB')
    expect(args.join(' ')).not.toContain('host.docker.internal')
    expect(args.slice(args.indexOf(IMAGE))).toEqual([IMAGE, 'node', '/Users/me/kan-do/scripts/e2e-linux.mjs', '--forward', '3300', '--', 'tests/e2e/a.spec.ts'])
  })

  it('limits the CPUs only for a number in E2E_LINUX_CPUS', () => {
    const at = (value?: string) => dockerArgs({ root: '/r', image: IMAGE, port: 1, playwright: [], env: { E2E_LINUX_CPUS: value } })
    expect(at('1').slice(5, 7)).toEqual(['--cpus', '1'])
    expect(at('1.5')).toContain('1.5')
    expect(at('all')).not.toContain('--cpus')
    expect(at()).not.toContain('--cpus')
  })

  it("keeps docker's own error (125) a failure once the preflight passed, never the unavailable skip (#1282 review)", () => {
    expect(runnerExit(125)).toBe(125)
    expect(runnerExit(125)).not.toBe(UNAVAILABLE_EXIT)
    expect(runnerExit(0)).toBe(0)
    expect(runnerExit(1)).toBe(1)
    expect(runnerExit(UNAVAILABLE_EXIT)).toBe(1)
  })

  it('accepts only a BASE_URL on this Mac with a port', () => {
    expect(localPort('http://localhost:3102')).toBe('3102')
    expect(localPort('http://127.0.0.1:3000/tasks')).toBe('3000')
    expect(localPort('https://kan-do-dev.example.de')).toBeNull()
    expect(localPort('not a url')).toBeNull()
  })
})

describe('e2e-linux preflight', () => {
  it('runs with a running VM and a pulled image, starting and pulling nothing', () => {
    const { result, calls } = check({})
    expect(result).toEqual({ ok: true, started: false, pulled: false })
    expect(calls).not.toContain('colima start')
    expect(calls.some(call => call.startsWith('docker pull'))).toBe(false)
  })

  it('refuses a checkout outside the home folder (colima shares only that), also a look-alike prefix', () => {
    expect(check({ root: '/opt/kan-do' }).result).toEqual({ ok: false, reason: expect.stringContaining('not under /Users/me') })
    expect(check({ root: '/Users/meier/kan-do' }).result.ok).toBe(false)
    expect(check({ root: '/opt/kan-do' }).calls).toEqual([])
  })

  it('refuses without a docker CLI', () => {
    expect(check({ failing: ['docker --version'] }).result).toEqual({ ok: false, reason: expect.stringContaining('no docker CLI') })
  })

  it('starts a stopped VM and says so', () => {
    const { result, calls } = check({ failing: ['docker info'] })
    expect(result).toEqual({ ok: true, started: true, pulled: false })
    expect(calls).toContain('colima start')
  })

  it('never starts a stopped VM with --no-start (the gate)', () => {
    const { result, calls } = check({ failing: ['docker info'], noStart: true })
    expect(result).toEqual({ ok: false, reason: expect.stringContaining('colima is stopped') })
    expect(calls).not.toContain('colima start')
  })

  it('refuses when colima is missing, its start fails, or docker still does not answer after it', () => {
    expect(check({ failing: ['docker info', 'colima version'] }).result).toEqual({ ok: false, reason: expect.stringContaining('colima is not installed') })
    expect(check({ failing: ['docker info', 'colima start'] }).result).toEqual({ ok: false, reason: expect.stringContaining('`colima start` failed') })
    expect(check({ failing: ['docker info', 'docker info after start'] }).result).toEqual({ ok: false, reason: expect.stringContaining('after `colima start`') })
  })

  it('pulls a missing image, and refuses with --no-pull (the gate) or when the pull fails', () => {
    const missing = `docker image inspect ${IMAGE}`
    const pulled = check({ failing: [missing] })
    expect(pulled.result).toEqual({ ok: true, started: false, pulled: true })
    expect(pulled.calls).toContain(`docker pull ${IMAGE}`)
    const gate = check({ failing: [missing], noPull: true })
    expect(gate.result).toEqual({ ok: false, reason: expect.stringContaining('is not pulled') })
    expect(gate.calls).not.toContain(`docker pull ${IMAGE}`)
    expect(check({ failing: [missing, `docker pull ${IMAGE}`] }).result).toEqual({ ok: false, reason: expect.stringContaining('docker pull') })
  })
})

describe('e2e-linux stopping the VM it started', () => {
  const ps = `docker ps -q --filter name=${containerName('')}`

  it('stops colima when no other Linux run uses it', () => {
    const fake = fakeRun([], { [ps]: '' })
    expect(stopColima(fake.run)).toBe(true)
    expect(fake.calls).toEqual([ps, 'colima stop'])
  })

  it('leaves it running while another Linux run has a container, or when docker does not answer', () => {
    const busy = fakeRun([], { [ps]: 'abc123\n' })
    expect(stopColima(busy.run)).toBe(false)
    expect(busy.calls).not.toContain('colima stop')
    const silent = fakeRun([ps])
    expect(stopColima(silent.run)).toBe(false)
    expect(silent.calls).not.toContain('colima stop')
  })
})
