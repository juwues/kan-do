// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

// #699: wf_pr_body_check refuses an `E2E-specs:` line that misses specs the pre-merge gate selects for the diff.
const root = resolve(__dirname, '../..')
const tmp = mkdtempSync(join(tmpdir(), 'e2e-selection-'))
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

/** Runs the check in the real checkout with a given list of changed files; `null` = passed. WF_CHANGED_HEAD='' keeps the gate off the branch's real git diff (doc-block-only and changed-line narrowing), as in `gateSpecs`. */
function check(files: string[], body: string, base?: string): string | null {
  const bodyFile = join(tmp, 'body.md')
  writeFileSync(bodyFile, body)
  try {
    execFileSync('bash', ['-c', `source .claude/issue-workflow.sh; wf_e2e_selection_check "${bodyFile}" "$FILES" ${base ?? ''}`], { cwd: root, stdio: 'pipe', env: { ...process.env, FILES: files.join('\n'), WF_CHANGED_HEAD: '' } })
    return null
  } catch (err) {
    return String((err as { stdout: Buffer }).stdout)
  }
}

const gateSpecs = (files: string[], base = 'main'): string[] =>
  JSON.parse(execFileSync('node', ['--disable-warning=ExperimentalWarning', 'scripts/e2e-gate.mjs'], { cwd: root, input: JSON.stringify({ files: files.map(path => ({ path })), body: '', baseRefName: base, headRefOid: '' }) }).toString()).specs as string[]

describe('wf_e2e_selection_check (#699)', () => {
  // Both are mapped to the same specs as the sheet files, but a branch that edits the sheet shell or its geometry changes the real git diff the gate reads (doc-block-only, changed lines), which narrows the selection: files a sheet PR does not touch keep this test independent of the branch (#1340)
  const files = ['composables/useSheetSpotlight.ts', 'assets/css/board-focus-overlay.css']

  it('names the specs the line misses', () => {
    const out = check(files, 'E2E-specs: smoke\n')
    expect(out).toContain('misses spec(s)')
    expect(out).toContain('scrollbar-shift')
  })

  it('passes when the line names every selected spec (space or comma separated)', () => {
    const specs = gateSpecs(files)
    expect(check(files, `E2E-specs: ${specs.join(' ')}\n`)).toBeNull()
    expect(check(files, `E2E-specs: ${specs.join(', ')}\n`)).toBeNull()
  })

  it('passes a docs-only diff, which selects nothing', () => {
    expect(check(['docs/a.md'], 'E2E-specs: smoke\n')).toBeNull()
  })

  // #955, #1159: a sprint PR into next needs the specs of its mapped files like one into main, minus what the sprint defers (design scan, screenshots, doc-block specs)
  it('asks a PR into next for the targeted list without the deferred specs, and the same diff into main for the whole list', () => {
    const intoNext = gateSpecs(files, 'next')
    expect(check(files, `E2E-specs: ${intoNext.join(' ')}\n`, 'next')).toBeNull()
    expect(check(files, 'E2E-specs: smoke\n', 'next')).toContain('scrollbar-shift')
    expect(check(files, 'E2E-specs: none\n', 'next')).toContain('smoke')
    expect(check(files, `E2E-specs: ${intoNext.join(' ')}\n`, 'main')).toContain('design-detect')
  })
})

// #915: a leading `none` on the line names no spec, as in the gate's `bodySpecNames`.
describe('wf_pr_body_check E2E-specs line (#915)', () => {
  function bodyCheck(body: string): string {
    const bodyFile = join(tmp, 'body-915.md')
    writeFileSync(bodyFile, body)
    try {
      // WF_CHANGED_FILES pins the diff (a docs-only one), so the result does not depend on the branch the tests run on (#925);
      // WF_CHANGED_PATCH pins its `assets/css` patch too: a branch with a `data-platform` rule failed the native-proof check here (#1326)
      execFileSync('bash', ['-c', `source .claude/issue-workflow.sh; wf_pr_body_check "${bodyFile}"`], { cwd: root, stdio: 'pipe', env: { ...process.env, WF_CHANGED_FILES: 'docs/a.md', WF_CHANGED_PATCH: '' } })
      return ''
    } catch (err) {
      return String((err as { stdout: Buffer }).stdout)
    }
  }

  it.each(['E2E-specs: none', 'E2E-specs: None (docs only)', 'E2E-specs: none, gate files only'])('accepts %s', (line) => {
    expect(bodyCheck(`${line}\n`)).toBe('')
  })

  it('accepts none with CRLF line endings', () => {
    expect(bodyCheck('E2E-specs: none\r\n')).toBe('')
  })

  it('names the selected specs when none meets a diff that selects some', () => {
    const out = check(['components/task/TaskMorphShell.vue', 'utils/sheetPlacement.ts'], 'E2E-specs: none\n')
    expect(out).toContain('misses spec(s)')
    expect(out).toContain('scrollbar-shift')
  })

  it('still refuses an unknown spec name', () => {
    expect(bodyCheck('E2E-specs: nonexistent-spec\n')).toContain('no tests/e2e/**/nonexistent-spec.spec.ts')
  })

  it('points the spaced spelling to the right line', () => {
    expect(bodyCheck('E2E specs: none\n')).toContain("'E2E-specs: none'")
  })
})
