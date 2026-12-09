// @vitest-environment node
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// The gate's E2E port picker (#349): never a port Chromium blocks, never one already listening.
const script = resolve(__dirname, '../../.claude/hooks/e2e-port.sh')
const pick = (start?: string) => spawnSync('/bin/bash', [script], {
  encoding: 'utf8',
  env: { ...process.env, ...(start ? { E2E_PORT_START: start } : {}) },
})

describe('e2e-port.sh', () => {
  it('skips 3659 (apple-sasl, ERR_UNSAFE_PORT) when it would be the first pick', () => {
    const result = pick('3659')
    expect(result.status).toBe(0)
    expect(result.stdout.trim()).toBe('3660')
  })

  it('always lands in 3200-3899 and never on a blocked port', () => {
    // The random picks, not busy ports, are under test: 30 picks in one bash with an `lsof` that finds no listener. Thirty
    // spawns each running the real `lsof` (it walks every process on the machine) timed out under load (#928).
    const bin = mkdtempSync(join(tmpdir(), 'e2e-port-'))
    writeFileSync(join(bin, 'lsof'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
    try {
      const result = spawnSync('/bin/bash', ['-c', `for i in $(seq 30); do /bin/bash "${script}" || exit 1; done`], {
        encoding: 'utf8',
        env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, E2E_PORT_START: '' },
      })
      expect(result.status, result.stderr).toBe(0)
      const ports = result.stdout.trim().split('\n').map(Number)
      expect(ports).toHaveLength(30)
      for (const port of ports) {
        expect(port).toBeGreaterThanOrEqual(3200)
        expect(port).toBeLessThan(3900)
        expect(port).not.toBe(3659)
      }
    }
    finally {
      rmSync(bin, { recursive: true, force: true })
    }
  })

  it('skips a port that is already listening', async () => {
    const server = createServer()
    await new Promise<void>(res => server.listen(3700, '127.0.0.1', res))
    try {
      const result = pick('3700')
      expect(result.stdout.trim()).toBe('3701')
    }
    finally {
      server.close()
    }
  })
})
