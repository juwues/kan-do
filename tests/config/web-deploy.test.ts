// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { buildsProductionBranch, webDeployDecision } from '../../scripts/web-deploy.mjs'

// #946: which published release reaches the production web instance (Julius, 2026-11-30).
describe('webDeployDecision', () => {
  it.each([
    ['0.24.0', 'beta', true],
    ['0.24.0', 'stable', true],
    ['0.24.0', 'alpha', false],
    ['0.24.0', null, false], // notes without a Stage line: the release default, alpha
    ['1.0.0', 'stable', true],
    ['1.2.3', 'beta', false],
    ['1.2.3', 'alpha', false],
    ['2.0.0', null, false],
  ] as const)('v%s %s -> deploy %s', (version, stage, deploy) => {
    expect(webDeployDecision({ version, stage }).deploy).toBe(deploy)
  })

  it('a manual run deploys any stage, also from 1.0', () => {
    expect(webDeployDecision({ version: '1.2.3', stage: 'beta', manual: true }).deploy).toBe(true)
    expect(webDeployDecision({ version: '0.25.0', stage: 'alpha', manual: true }).deploy).toBe(true)
  })

  it('refuses a version that is not plain X.Y.Z', () => {
    expect(() => webDeployDecision({ version: 'v1.0.0', stage: 'stable' })).toThrow()
    expect(() => webDeployDecision({ version: '1.0.0-beta.1', stage: 'beta' })).toThrow()
  })

  it('a tag from before #946 cannot be built on the production branch', () => {
    expect(buildsProductionBranch("export const PRODUCTION_BRANCH = 'production'")).toBe(true)
    expect(buildsProductionBranch("if (branch === 'main') return 'production'")).toBe(false)
    expect(buildsProductionBranch('')).toBe(false)
  })
})
