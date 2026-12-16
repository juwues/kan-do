// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

// #1310: a diff that touches the native-mobile list (WF_NATIVE_MOBILE_GLOBS) needs the iPhone + iPad tables of
// scripts/ios-scrollviews.sh in the PR body, or an explicit `iOS native proof: n/a (<reason>)` line.
const root = resolve(__dirname, '../..')
const tmp = mkdtempSync(join(tmpdir(), 'native-proof-'))
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

/** Runs wf_native_proof_check on a pinned file list and CSS patch; `null` = passed, else the refusal text. */
function check(files: string[], body: string, patch = ''): string | null {
  const bodyFile = join(tmp, 'body.md')
  writeFileSync(bodyFile, body)
  try {
    execFileSync('bash', ['-c', 'source .claude/issue-workflow.sh; export WF_CHANGED_PATCH="$PATCH"; wf_native_proof_check "$BODY" "$FILES" main'], { cwd: root, stdio: 'pipe', env: { ...process.env, FILES: files.join('\n'), PATCH: patch, BODY: bodyFile } })
    return null
  } catch (err) {
    return String((err as { stdout: Buffer }).stdout)
  }
}

const TABLES = `## iOS native proof
\`\`\`
== iPhone · iPhone 17 (8CED147F-4A03-44CF-9A69-F3BAA15B675F) · iOS 27.0 · a03109dd ==
view                 content      bounds       overflow  bounces  alwaysBounceV
WKScrollView         393x852      393x852      no        1        0

== iPad · iPad Pro 11-inch (M5) (1FC980BF-C703-4F09-A11C-BCCC4D9EB2ED) · iOS 27.0 · a03109dd ==
view                 content      bounds       overflow  bounces  alwaysBounceV
WKScrollView         834x1194     834x1194     no        1        0
\`\`\`
`

describe('wf_native_proof_check (#1310)', () => {
  it('refuses a diff of the native-mobile list without proof, and names the command', () => {
    for (const file of ['src-tauri/src/ios_scroll.rs', 'scripts/ios-build.sh', 'src-tauri/gen/apple/project.yml', 'plugins/desktop-shell.client.ts', 'assets/css/eink.css', 'src-tauri/gen/android/app/build.gradle.kts']) {
      const out = check([file, 'docs/a.md'], 'E2E-specs: none\n')
      expect(out, file).toContain('scripts/ios-scrollviews.sh')
    }
  })

  it('passes with the iPhone and the iPad table', () => {
    expect(check(['src-tauri/src/ios_scroll.rs'], `E2E-specs: none\n\n${TABLES}`)).toBeNull()
  })

  it('refuses a proof of one device class', () => {
    const iphoneOnly = TABLES.split('== iPad')[0] ?? ''
    expect(check(['src-tauri/src/ios_scroll.rs'], iphoneOnly)).toContain('iPhone')
    expect(check(['src-tauri/src/ios_scroll.rs'], TABLES.replace('## iOS native proof\n', ''))).toContain('## iOS native proof')
  })

  it('takes an explicit n/a line with a reason, not an empty one', () => {
    expect(check(['scripts/android-build.sh'], 'iOS native proof: n/a (Android only)\n')).toBeNull()
    expect(check(['scripts/android-build.sh'], 'iOS native proof: n/a ()\n')).not.toBeNull()
    expect(check(['scripts/android-build.sh'], 'iOS native proof: n/a\n')).not.toBeNull()
  })

  it('ignores a diff outside the list, also a lookalike path', () => {
    expect(check(['components/task/TaskCard.vue', 'docs/features/ios-spike.md', 'scripts/e2e-gate.mjs', 'scripts/ios.txt'], '')).toBeNull()
    expect(check(['store/tasks.ts', 'src-tauri/src/lib.rs', 'src-tauri/src/data_file.rs'], '')).toBeNull()
  })

  it('reads a data-platform rule of assets/css from the patch', () => {
    const added = '+html[data-shell="desktop"][data-platform="ios"] .column-group-mid {\n'
    const removed = '-  html[data-shell="desktop"][data-platform="android"] body {\n'
    expect(check(['assets/css/utilities.css'], '', added)).toContain('iOS native proof')
    expect(check(['assets/css/utilities.css'], '', removed)).toContain('iOS native proof')
    expect(check(['assets/css/utilities.css'], '', '+.card { padding: 4px; }\n')).toBeNull()
    expect(check(['assets/css/utilities.css'], '', '+++ b/assets/css/data-platform="ios".css\n')).toBeNull()
    expect(check(['assets/css/utilities.css'], TABLES, added)).toBeNull()
  })

  it('is part of wf_pr_body_check', () => {
    // the gate selects specs for any file under scripts/, so the body names them and only the iOS proof is missing
    const file = 'scripts/ios-build.sh'
    const specs = (JSON.parse(execFileSync('node', ['--disable-warning=ExperimentalWarning', 'scripts/e2e-gate.mjs'], { cwd: root, input: JSON.stringify({ files: [{ path: file }], body: '', baseRefName: 'main', headRefOid: '' }) }).toString()) as { specs: string[] }).specs
    const run = (extra: string) => {
      writeFileSync(join(tmp, 'wf.md'), `E2E-specs: ${specs.join(' ')}\n${extra}`)
      try {
        execFileSync('bash', ['-c', 'source .claude/issue-workflow.sh; export WF_CHANGED_FILES="$FILE" WF_CHANGED_PATCH=""; wf_pr_body_check "$BODY"'], { cwd: root, stdio: 'pipe', env: { ...process.env, FILE: file, BODY: join(tmp, 'wf.md') } })
        return null
      } catch (err) {
        return String((err as { stdout: Buffer }).stdout)
      }
    }
    expect(run('')).toContain('iOS native proof')
    expect(run(TABLES)).toBeNull()
  })
})
