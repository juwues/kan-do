// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

// merge=union keeps both sides of a conflicting hunk: only safe for append-only files (#980). Adding a path here is a
// deliberate decision: check the file's edit history for in-place edits first.
const APPEND_ONLY = ['.claude/retro-log.md', '.claude/retro-size.md', '.claude/retro-archive.md']

const root = join(__dirname, '../..')
const unionPaths = readFileSync(join(root, '.gitattributes'), 'utf8')
  .split('\n')
  .filter((l) => l.trim() && !l.startsWith('#') && /\bmerge=union\b/.test(l))
  .map((l) => l.split(/\s+/)[0] as string)

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('.gitattributes merge=union', () => {
  it('lists exactly the append-only files and each exists', () => {
    expect(unionPaths).toEqual(APPEND_ONLY)
    for (const p of unionPaths) expect(existsSync(join(root, p))).toBe(true)
  })

  it('merges two branches appending to the same place without a conflict', () => {
    const dir = mkdtempSync(join(tmpdir(), 'union-'))
    dirs.push(dir)
    // Scrubbed env: the hook environment must not leak GIT_DIR and friends into the throwaway repo.
    const env = { PATH: process.env.PATH ?? '', HOME: dir, GIT_CONFIG_NOSYSTEM: '1' }
    const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { env, encoding: 'utf8' })
    git('init', '-q', '-b', 'main')
    git('config', 'user.email', 't@example.com')
    git('config', 'user.name', 't')
    git('config', 'commit.gpgsign', 'false')
    writeFileSync(join(dir, '.gitattributes'), 'log.md merge=union\n')
    writeFileSync(join(dir, 'log.md'), '| a |\n')
    git('add', '.')
    git('commit', '-q', '-m', 'base')
    git('checkout', '-q', '-b', 'one')
    writeFileSync(join(dir, 'log.md'), '| a |\n| one |\n')
    git('commit', '-qam', 'one')
    git('checkout', '-q', 'main')
    writeFileSync(join(dir, 'log.md'), '| a |\n| two |\n')
    git('commit', '-qam', 'two')
    git('merge', '-q', '--no-edit', 'one')
    const merged = readFileSync(join(dir, 'log.md'), 'utf8')
    expect(merged).toContain('| one |')
    expect(merged).toContain('| two |')
  })
})
