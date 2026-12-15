// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { merge, restMerge, hook, restBin } from '../helpers/e2eBeforeMergeHook'

// Split from one file so Vitest runs the parts in parallel (#1127); shared setup: tests/helpers/e2eBeforeMergeHook.ts.
// Commands that only look like a merge pass untouched.

describe('e2e-before-merge hook matcher', () => {
  it.each([
    `git commit -m "note: ${merge()} later"`,
    `echo ${merge()}`,
    'gh pr view 12',
    `gh api repos/o/r/pulls/12/${'mer' + 'ge'}`,
    `gh api -X GET repos/o/r/pulls/12/${'mer' + 'ge'}`,
    `gh api -X PUT repos/o/r/pulls/12/comments`,
    // a PUT elsewhere whose text only mentions a merge path with spaces in it is no merge
    `gh api -X PUT repos/o/r/pulls/12/update-branch -f note="see pulls/x y/${'mer' + 'ge'}"`,
    `echo ${restMerge()}`,
    `git commit -m "x\n${restMerge()}\nmore"`,
    `cat <<EOF\n${restMerge()}\nEOF`,
    // multi-line commit message, a line starts with the command (#506)
    `git commit -m "fix the hook\n\n${merge()} stays blocked on a failing gate\nmore text"`,
    `git commit -m 'fix the hook\n${merge('', '/usr/bin/gh')} 12'`,
    // heredoc body that names the command, plain and with a prefix on the same command (#506 second sighting)
    `cat > f <<'EOF'\n- [ ] Real invocations still trigger: ${merge()} --merge\nEOF`,
    `S=/tmp/scratchpad; cat > "$S/ac.md" <<EOF\n${merge()}\nEOF`,
    `cat <<-EOF\n\t${merge('E2E_GATE=full ')}\n\tEOF`,
    // a full-gate prefix inside a quoted string is no switch and no merge
    `echo "E2E_GATE=full ${merge()}"`,
    `# ${merge()}\nls`,
    `printf '%s' "a;${merge()}"`,
    // other gh commands and wrappers that do not run a merge
    'gh -R o/r pr view 12',
    'gh -R o/r issue comment 12 -b "pr merge 12"',
    `env -i echo ${merge()}`,
    `sudo -u x echo gh pr ${'mer' + 'ge'} 12`,
    `/usr/bin/sudo /bin/echo gh pr ${'mer' + 'ge'} 12`,
    `doas echo gh pr ${'mer' + 'ge'} 12`,
    `echo "$(echo hi)" "(${merge()})"`,
    // heredoc bodies stay ignored, also two on a line and with an options-carrying wrapper
    `cat <<A <<B\n${merge()}\nA\n${restMerge()}\nB`,
    `env -i cat <<EOF\nenv -i ${merge()}\nEOF`,
    `cat <<EOF\nEOF\necho done`,
    // wrappers and quoted words that run something else
    'timeout 60 echo gh pr merge 12',
    'nice -n 5 echo hi',
    'xargs echo gh pr merge',
    '\\echo gh pr merge 12',
    '"echo" gh pr merge 12',
    'setsid echo gh pr merge 12',
    'caffeinate -t 60 echo hi',
    'chronic echo gh pr merge 12',
    'unbuffer echo gh pr merge 12',
    "$'\\x65cho' gh pr merge 12",
    '$"echo" gh pr merge 12',
    'export GH_REPO=o/r; gh pr view 12',
    // heredoc bodies: escaped or quoted substitutions run nothing, a real terminator and tab-indented <<- still end the body
    `cat <<EOF\n\\$(${merge()})\nEOF`,
    `cat <<EOF\n\\\\\\$(${merge()})\nEOF`, // three backslashes: the last one escapes the substitution
    `cat <<'EOF'\n$(${merge()})\nEOF`,
    `cat <<"EOF"\n\`${merge()}\`\nEOF`,
    `cat <<EOF\n$(echo hi)\nEOF\necho done`,
    `cat <<EOF\n${merge()}\nEOF\n$(echo hi)`,
    `cat <<-EOF\n\t${merge()}\n\tEOF`,
    // a spaced `  EOF` is body for bash (only the bare word ends it), so the line behind it stays body too
    `cat <<EOF\n EOF\n${merge()}\nEOF`,
    `cat <<EOF\nEOF \n${merge()}\nEOF`,
    `cat <<-EOF\n  EOF\n${merge()}\nEOF`,
  ])('ignores %j', (command) => {
    const result = hook(command)
    expect(result.stderr).not.toContain('cannot resolve the PR head SHA')
    expect(result.status).toBe(0)
  })

  // A PR merged by another hand while the session waited: its worktree may be gone, a gate run would only fail.
  it('lets an already merged PR through without a gate run', () => {
    const result = hook('gh pr merge 13', restBin)
    expect(result.stderr).toContain('already merged')
    expect(result.status).toBe(0)
  })
})
