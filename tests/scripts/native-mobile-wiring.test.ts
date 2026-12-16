// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// #1313: the native-mobile file list is one list (WF_NATIVE_MOBILE_GLOBS in .claude/issue-workflow.sh). The rule that loads for
// those files, the iOS proof check and the device check (agent-workflow#231) read it; this keeps them in step.
const root = resolve(__dirname, '../..')

/** Prints one array of `.claude/issue-workflow.sh` (or a scalar) as lines. */
function profile(expr: string): string[] {
  const out = execFileSync('bash', ['-c', `source .claude/issue-workflow.sh; ${expr}`], { cwd: root, encoding: 'utf8' })
  return out.split('\n').filter(Boolean)
}

/** The `paths:` list of a rule's frontmatter. */
function rulePaths(file: string): string[] {
  const text = readFileSync(resolve(root, file), 'utf8')
  const front = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? ''
  return [...front.matchAll(/^\s+-\s+"(.+)"$/gm)].map(m => m[1] as string)
}

describe('native-mobile wiring (#1313)', () => {
  const globs = profile('printf "%s\\n" "${WF_NATIVE_MOBILE_GLOBS[@]}"')

  it('has the rule paths of native-platforms.md equal to WF_NATIVE_MOBILE_GLOBS, glob for glob', () => {
    expect(globs.length).toBeGreaterThan(0)
    expect(rulePaths('.claude/rules/native-platforms.md').sort()).toEqual([...globs].sort())
  })

  it('uses the same list for the device check, and names a skill that exists', () => {
    expect(profile('printf "%s\\n" "${WF_DEVICE_GLOBS[@]}"')).toEqual(globs)
    const [skill] = profile('printf "%s\\n" "$WF_DEVICE_SKILL"')
    expect(skill).toBe('mobile-verify')
    expect(existsSync(resolve(root, '.claude/skills', skill as string, 'SKILL.md'))).toBe(true)
  })

  it('has a Devices section in the profile that names the daily app as off limits', () => {
    const body = readFileSync(resolve(root, '.claude/issue-workflow.md'), 'utf8')
    const devices = /^## Devices\n([\s\S]*?)(?=^## )/m.exec(body)?.[1] ?? ''
    expect(devices).toContain('matrix:')
    expect(devices).toContain('never:')
    expect(devices).toContain('io.github.jaylouiz.kando`')
  })
})
