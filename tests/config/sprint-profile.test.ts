// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { INTEGRATION_BRANCH } from '../../scripts/sprint-base.mjs'
import { branchKind } from '../../scripts/workers-preview.mjs'

// #955: the sprint integration branch is named in prose (the profile) and in code (the detector, the PR-body check, the
// cleanup hook); these stay in step, and the branch never deploys.

const root = resolve(__dirname, '../..')
const read = (rel: string) => readFileSync(join(root, rel), 'utf8')

describe('sprint integration branch (#955)', () => {
  it('the profile section names the detector\'s branch on the lines the agent-workflow shape asks for', () => {
    const section = /^## Sprint\n([\s\S]*?)(?=^## )/m.exec(read('.claude/issue-workflow.md'))?.[1] ?? ''
    for (const line of ['integration branch', 'light checks', 'deferred', 'test build', 'hardening checklist']) {
      expect(section, line).toMatch(new RegExp(`^- ${line}: `, 'm'))
    }
    expect(/^- integration branch: `([^`]+)`/m.exec(section)?.[1]).toBe(INTEGRATION_BRANCH)
    expect(section).toContain('.claude/issue-workflow/sprint.md')
  })

  it('the PR-body check and the cleanup hook use the same name', () => {
    expect(read('.claude/issue-workflow.sh')).toContain(`'^Sprint:[[:space:]]*${INTEGRATION_BRANCH}[[:space:]]*$'`)
    expect(read('.claude/hooks/cleanup-merged.sh')).toContain(`refs/remotes/origin/${INTEGRATION_BRANCH}`)
  })

  // #973: the sprint pilot moved the config tests, the rendered scan and the design gate into the sprint build and made
  // hardening run the full gate once; the partial, the profile section and the hooks say the same
  it('lists tests/config, the rendered scan and the design gate as light checks, not as deferred', () => {
    const partial = read('.claude/issue-workflow/sprint.md')
    const light = /^## Light checks\n([\s\S]*?)(?=^## )/m.exec(partial)?.[1] ?? ''
    const deferred = /^## Deferred to hardening\n([\s\S]*?)(?=^## )/m.exec(partial)?.[1] ?? ''
    expect(light).toContain('vitest run tests/config')
    expect(light).toContain('rendered Impeccable scan')
    expect(light).toContain('/impeccable critique')
    expect(deferred).not.toMatch(/^Rendered Impeccable scan|design gate \(`\/impeccable critique`\)/m)
    const section = /^## Sprint\n([\s\S]*?)(?=^## )/m.exec(read('.claude/issue-workflow.md'))?.[1] ?? ''
    expect(/^- light checks: (.*)$/m.exec(section)?.[1]).toMatch(/tests\/config.*rendered scan.*design gate/)
    expect(/^- deferred: (.*)$/m.exec(section)?.[1]).not.toMatch(/rendered scan|design gate/)
    expect(read('.claude/hooks/verify.sh')).toContain('step config-tests npx vitest run tests/config')
    expect(read('.githooks/pre-push')).toContain('exec npx vitest run tests/config')
  })

  it('has the hardening checklist name one final scan and one final full gate run, stamped through the merge hook', () => {
    const checklist = /^## Hardening checklist\n([\s\S]*)/m.exec(read('.claude/issue-workflow/sprint.md'))?.[1] ?? ''
    expect(checklist).toContain('one final rendered Impeccable scan')
    expect(checklist).toContain('**One final gate run**')
    expect(checklist).toContain(`printf '{"tool_input":{"command":"E2E_GATE=full gh pr merge <pr>"}}' | bash .claude/hooks/e2e-before-merge.sh`)
    expect(checklist).not.toContain('testing-mode')
  })

  it('never deploys: CI pushes run on main only, releases on tags, Workers Builds skips the branch', () => {
    expect(read('.github/workflows/ci.yml')).toMatch(/^ {2}push:\n {4}branches: \[main\]\n/m)
    expect(read('.github/workflows/release.yml')).toMatch(/^ {2}push:\n {4}tags: \['v\*\.\*\.\*'\]\n/m)
    expect(branchKind(INTEGRATION_BRANCH)).toBe('skip')
  })
})
