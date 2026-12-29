#!/usr/bin/env node
/**
 * `gh` for cloud sessions: the GitHub proxy there refuses GraphQL, which `gh issue`, `gh pr`, `gh label` and `gh repo view`
 * use. This wrapper serves the subcommands the workflow skills and hooks call over REST (`gh api`) and hands every other
 * command to the real `gh` unchanged. `.claude/hooks/cloud-setup.sh` puts it in front of the real one on PATH; never local.
 *
 * - An option or JSON field it does not know is an error (exit 64), never ignored: a dropped filter would answer wrongly.
 * - `gh pr merge <n>` first runs the E2E merge gate (`.claude/hooks/e2e-before-merge.sh`) itself, because the threads of a
 *   claude.ai project do not run the repository's hooks. A refused gate means no merge.
 * - Not covered: `--attach` (needs an upload route the proxy does not have) and `gh api graphql` (issue statuses).
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { accessSync, constants, existsSync, readFileSync, realpathSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SELF = realpathSync(fileURLToPath(import.meta.url))
const PAGE = 100

/** Options per command: `v` takes a value, `l` takes a value and repeats (comma lists split), `b` is a switch. */
const VIEW = { '--json': 'v', '--jq': 'v', '--repo': 'v' }
const BODY = { '--body': 'v', '--body-file': 'v', '--repo': 'v' }
const LABELS = { '--add-label': 'l', '--remove-label': 'l', '--add-assignee': 'l', '--remove-assignee': 'l' }
const SPECS = {
  'issue view': { ...VIEW, '--comments': 'b' },
  'issue list': { ...VIEW, '--state': 'v', '--label': 'l', '--limit': 'v', '--search': 'v', '--assignee': 'v' },
  'issue create': { ...BODY, '--title': 'v', '--label': 'l', '--assignee': 'l' },
  'issue edit': { ...BODY, ...LABELS, '--title': 'v' },
  'issue comment': BODY,
  'issue close': { '--reason': 'v', '--comment': 'v', '--repo': 'v' },
  'issue reopen': { '--repo': 'v' },
  'pr view': { ...VIEW, '--comments': 'b' },
  'pr list': { ...VIEW, '--state': 'v', '--label': 'l', '--limit': 'v', '--head': 'v', '--base': 'v' },
  'pr create': { ...BODY, '--title': 'v', '--base': 'v', '--head': 'v', '--draft': 'b', '--label': 'l', '--assignee': 'l' },
  'pr edit': { ...BODY, ...LABELS, '--title': 'v', '--base': 'v' },
  'pr comment': BODY,
  'pr diff': { '--name-only': 'b', '--repo': 'v' },
  'pr checks': VIEW,
  'pr merge': { '--merge': 'b', '--squash': 'b', '--rebase': 'b', '--match-head-commit': 'v', '--repo': 'v' },
  'label create': { '--force': 'b', '--color': 'v', '--description': 'v', '--repo': 'v' },
  'label list': { ...VIEW, '--limit': 'v' },
  'repo view': VIEW,
}
const SHORT = { '-R': '--repo', '-q': '--jq', '-F': '--body-file', '-b': '--body', '-t': '--title', '-l': '--label', '-L': '--limit', '-s': '--state', '-S': '--search', '-a': '--assignee', '-B': '--base', '-H': '--head', '-d': '--draft', '-r': '--reason', '-c': '--comments', '-f': '--force', '-m': '--merge' }
const SHORT_BY_COMMAND = { 'issue close': { '-c': '--comment' }, 'label create': { '-c': '--color', '-d': '--description' }, 'pr merge': { '-s': '--squash', '-r': '--rebase' } }

export class UsageError extends Error {}

/**
 * Splits argv into the command, its options and positionals; null when the wrapper does not serve the command.
 * @param {string[]} argv
 */
export function parse(argv) {
  let rest = [...argv]
  let repo
  // gh accepts -R before the subcommand too
  while (rest[0] === '-R' || rest[0] === '--repo') { repo = rest[1]; rest = rest.slice(2) }
  let sub = rest[1]
  let tail = rest.slice(2)
  if (sub === '-R' || sub === '--repo') { repo = rest[2]; sub = rest[3]; tail = rest.slice(4) }
  const command = `${rest[0]} ${sub}`
  const spec = Object.hasOwn(SPECS, command) ? SPECS[command] : null
  if (!spec || tail.includes('--help') || tail.includes('-h')) return null
  const opts = repo ? { '--repo': repo } : {}
  const args = []
  for (let i = 0; i < tail.length; i++) {
    const word = tail[i]
    if (!word.startsWith('-') || word === '-') { args.push(word); continue }
    const eq = word.startsWith('--') ? word.indexOf('=') : -1
    const raw = eq > 0 ? word.slice(0, eq) : word
    const name = SHORT_BY_COMMAND[command]?.[raw] ?? SHORT[raw] ?? raw
    const kind = spec[name]
    if (!kind) throw new UsageError(`${command}: option ${raw} is not supported in cloud sessions; use gh api (REST)`)
    if (kind === 'b') { opts[name] = true; continue }
    const value = eq > 0 ? word.slice(eq + 1) : tail[++i]
    if (value === undefined) throw new UsageError(`${command}: ${raw} needs a value`)
    if (kind === 'l') opts[name] = [...(opts[name] ?? []), ...value.split(',').map(item => item.trim()).filter(Boolean)]
    else opts[name] = value
  }
  return { command, opts, args }
}

const user = login => login && { login: login.login }
const labels = item => item.labels.map(({ name, color, description }) => ({ name, color, description }))
/** GraphQL field name -> value from the REST object; a function may ask for more through `more`. */
const COMMON = {
  number: i => i.number, title: i => i.title, body: i => i.body ?? '', url: i => i.html_url, id: i => i.node_id,
  labels, author: i => user(i.user), assignees: i => i.assignees.map(user), milestone: i => i.milestone && { title: i.milestone.title, number: i.milestone.number },
  createdAt: i => i.created_at, updatedAt: i => i.updated_at, closedAt: i => i.closed_at,
  comments: (i, more) => more(`issues/${i.number}/comments`).map(c => ({
    id: c.node_id, author: user(c.user), authorAssociation: c.author_association, body: c.body, createdAt: c.created_at, url: c.html_url,
  })),
}
const ISSUE = { ...COMMON, state: i => i.state.toUpperCase(), stateReason: i => (i.state_reason ?? '').toUpperCase() }
const PULL = {
  ...COMMON,
  state: p => (p.merged_at ? 'MERGED' : p.state.toUpperCase()), isDraft: p => p.draft, mergedAt: p => p.merged_at,
  headRefName: p => p.head.ref, headRefOid: p => p.head.sha, baseRefName: p => p.base.ref, baseRefOid: p => p.base.sha,
  isCrossRepository: p => p.head.repo?.full_name !== p.base.repo.full_name,
  files: (p, more) => more(`pulls/${p.number}/files`).map(f => ({ path: f.filename, additions: f.additions, deletions: f.deletions })),
  commits: (p, more) => more(`pulls/${p.number}/commits`).map(c => ({ oid: c.sha, messageHeadline: c.commit.message.split('\n')[0] })),
}
/** Only the single-PR route carries these; asked for on a list they would read as unknown. */
const PULL_ONE = {
  ...PULL,
  mergeable: p => (p.mergeable === null ? 'UNKNOWN' : p.mergeable ? 'MERGEABLE' : 'CONFLICTING'),
  mergeStateStatus: p => p.mergeable_state.toUpperCase(),
  mergeCommit: p => (p.merged_at ? { oid: p.merge_commit_sha } : null),
}
const REPO = { nameWithOwner: r => r.full_name, name: r => r.name, url: r => r.html_url, defaultBranchRef: r => ({ name: r.default_branch }), isPrivate: r => r.private, owner: r => ({ login: r.owner.login }) }
const LABEL = { name: l => l.name, color: l => l.color, description: l => l.description ?? '' }
const CHECK = { name: c => c.name, bucket: c => c.bucket, state: c => c.state, link: c => c.link, workflow: c => c.workflow }

/** Picks the asked fields of one item; an unknown field is an error, as in gh. */
export function pick(item, fields, map, more = () => []) {
  return Object.fromEntries(fields.map((field) => {
    if (!Object.hasOwn(map, field)) throw new UsageError(`JSON field "${field}" is not supported in cloud sessions; use gh api (REST)`)
    return [field, map[field](item, more)]
  }))
}

/** gh's buckets for a check run or commit status. */
export function bucket(state) {
  if (['success', 'neutral'].includes(state)) return 'pass'
  if (state === 'skipped') return 'skipping'
  if (state === 'cancelled') return 'cancel'
  return ['queued', 'in_progress', 'pending', 'waiting', 'requested', 'expected'].includes(state) ? 'pending' : 'fail'
}

/** The real gh: the first `gh` on PATH that is not this file. */
function realGh() {
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    const file = join(dir, 'gh')
    try {
      accessSync(file, constants.X_OK)
      if (realpathSync(file) !== SELF) return file
    } catch { /* not in this folder */ }
  }
  throw new Error('gh-rest: no real gh on PATH')
}

function run(gh, argv) {
  const parsed = parse(argv)
  if (!parsed) {
    const result = spawnSync(gh, argv, { stdio: 'inherit' })
    return result.status ?? 1
  }
  const { command, opts, args } = parsed
  const git = (...words) => execFileSync('git', words, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  const slug = text => /(?:^|[/:])([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(text ?? '')?.[1]
  let repo = opts['--repo'] ?? process.env.GH_REPO
  if (command === 'repo view' && args[0]) repo = args[0]
  // An issue or PR URL names its repository itself
  const target = /github\.com\/([\w.-]+\/[\w.-]+)\/(?:issues|pull)\/(\d+)/.exec(args[0] ?? '')
  if (target) { repo = target[1]; args[0] = target[2] }
  repo = slug(repo ?? git('remote', 'get-url', 'origin'))
  if (!repo) throw new UsageError('cannot tell the repository; pass -R owner/repo')

  const call = (words, input) => execFileSync(gh, ['api', ...words], { encoding: 'utf8', input: input && JSON.stringify(input), maxBuffer: 256 * 1024 * 1024, stdio: ['pipe', 'pipe', 'inherit'] })
  const get = path => JSON.parse(call([`repos/${repo}/${path}`]))
  const send = (method, path, input) => JSON.parse(call(['-X', method, `repos/${repo}/${path}`, '--input', '-'], input) || 'null')
  const pages = (path, limit = Infinity, keep = () => true, list = page => page) => {
    const found = []
    for (let page = 1; ; page++) {
      const items = list(get(`${path}${path.includes('?') ? '&' : '?'}per_page=${PAGE}&page=${page}`))
      found.push(...items.filter(keep))
      if (items.length < PAGE || found.length >= limit) return found.slice(0, limit)
    }
  }
  const query = params => new URLSearchParams(Object.entries(params).filter(([, value]) => value)).toString()
  const print = (value, plain) => {
    if (!opts['--json']) return console.log(plain(value))
    const text = JSON.stringify(value)
    if (!opts['--jq']) return console.log(text)
    process.stdout.write(execFileSync('jq', ['-rc', opts['--jq']], { encoding: 'utf8', input: text, maxBuffer: 256 * 1024 * 1024 }))
  }
  const show = (item, map) => print(opts['--json'] ? pick(item, opts['--json'].split(','), map, pages) : item,
    i => [`${i.title}`, `#${i.number} ${i.state} ${i.html_url}`, `labels: ${i.labels.map(l => l.name).join(', ')}`, '', i.body ?? '',
      ...(opts['--comments'] ? pages(`issues/${i.number}/comments`).map(c => `\n--- ${c.user?.login} ${c.created_at}\n${c.body}`) : [])].join('\n'))
  const showAll = (items, map) => print(opts['--json'] ? items.map(i => pick(i, opts['--json'].split(','), map, pages)) : items,
    all => all.map(i => `${i.number}\t${i.state}\t${i.title}`).join('\n'))
  const bodyText = () => (opts['--body-file'] !== undefined ? readFileSync(opts['--body-file'] === '-' ? 0 : opts['--body-file'], 'utf8') : opts['--body'])
  const limit = Number(opts['--limit'] ?? 30)
  if (!Number.isInteger(limit) || limit < 1) throw new UsageError(`invalid limit: ${opts['--limit']}`)
  const number = () => {
    if (/^#?\d+$/.test(args[0] ?? '')) return args[0].replace('#', '')
    if (!command.startsWith('pr ')) throw new UsageError(`${command}: needs a number`)
    const branch = args[0] ?? git('branch', '--show-current')
    const [pull] = pages(`pulls?${query({ state: 'all', head: `${repo.split('/')[0]}:${branch}` })}`, 1)
    if (!pull) throw new Error(`no pull requests found for branch "${branch}"`)
    return String(pull.number)
  }
  const editItem = (n, kind) => {
    const body = bodyText()
    const change = { ...(opts['--title'] !== undefined && { title: opts['--title'] }), ...(body !== undefined && { body }), ...(opts['--base'] && { base: opts['--base'] }) }
    // Labels before the removal and the body last would leave a half-edited issue silent: each call throws on failure
    if (Object.keys(change).length) send('PATCH', `${kind}/${n}`, change)
    if (opts['--add-label']) send('POST', `issues/${n}/labels`, { labels: opts['--add-label'] })
    if (opts['--remove-label']) {
      const present = new Set(get(`issues/${n}`).labels.map(l => l.name))
      for (const name of opts['--remove-label'].filter(l => present.has(l))) call(['-X', 'DELETE', `repos/${repo}/issues/${n}/labels/${encodeURIComponent(name)}`])
    }
    if (opts['--add-assignee']) send('POST', `issues/${n}/assignees`, { assignees: opts['--add-assignee'] })
    if (opts['--remove-assignee']) send('DELETE', `issues/${n}/assignees`, { assignees: opts['--remove-assignee'] })
  }
  const state = (allowed) => {
    const value = opts['--state'] ?? 'open'
    if (!allowed.includes(value)) throw new UsageError(`${command}: invalid state ${value}`)
    return value
  }

  switch (command) {
    case 'issue view': show(get(`issues/${number()}`), ISSUE); break
    case 'issue list': {
      const wanted = state(['open', 'closed', 'all'])
      if (opts['--search'] === undefined) {
        showAll(pages(`issues?${query({ state: wanted, labels: opts['--label']?.join(','), assignee: opts['--assignee'] })}`, limit, i => !i.pull_request), ISSUE)
        break
      }
      const q = [opts['--search'], `repo:${repo}`, 'is:issue', wanted !== 'all' && `state:${wanted}`, opts['--assignee'] && `assignee:${opts['--assignee']}`, ...(opts['--label'] ?? []).map(l => `label:"${l}"`)].filter(Boolean).join(' ')
      showAll(JSON.parse(call(['-X', 'GET', 'search/issues', '-f', `q=${q}`, '-F', `per_page=${Math.min(limit, PAGE)}`])).items, ISSUE)
      break
    }
    case 'issue create': {
      if (!opts['--title']) throw new UsageError('issue create: --title is required')
      console.log(send('POST', 'issues', { title: opts['--title'], body: bodyText() ?? '', labels: opts['--label'], assignees: opts['--assignee'] }).html_url)
      break
    }
    case 'issue edit': editItem(number(), 'issues'); break
    case 'issue comment':
    case 'pr comment': {
      const body = bodyText()
      if (!body?.trim()) throw new UsageError(`${command}: needs --body or --body-file`)
      console.log(send('POST', `issues/${number()}/comments`, { body }).html_url)
      break
    }
    case 'issue close': {
      const n = number()
      if (opts['--comment']) send('POST', `issues/${n}/comments`, { body: opts['--comment'] })
      send('PATCH', `issues/${n}`, { state: 'closed', state_reason: (opts['--reason'] ?? 'completed').replace(' ', '_') })
      break
    }
    case 'issue reopen': send('PATCH', `issues/${number()}`, { state: 'open' }); break
    case 'pr view': show(get(`pulls/${number()}`), PULL_ONE); break
    case 'pr list': {
      const wanted = state(['open', 'closed', 'merged', 'all'])
      const keep = p => (wanted !== 'merged' || p.merged_at) && (wanted !== 'closed' || !p.merged_at) && (opts['--label'] ?? []).every(l => p.labels.some(have => have.name === l))
      showAll(pages(`pulls?${query({ state: wanted === 'merged' ? 'closed' : wanted, head: opts['--head'] && `${repo.split('/')[0]}:${opts['--head']}`, base: opts['--base'] })}`, limit, keep), PULL)
      break
    }
    case 'pr create': {
      const body = bodyText()
      if (!opts['--title'] || body === undefined) throw new UsageError('pr create: --title and --body or --body-file are required')
      const pull = send('POST', 'pulls', { title: opts['--title'], body, head: opts['--head'] ?? git('branch', '--show-current'), base: opts['--base'] ?? JSON.parse(call([`repos/${repo}`])).default_branch, draft: !!opts['--draft'] })
      if (opts['--label']) send('POST', `issues/${pull.number}/labels`, { labels: opts['--label'] })
      if (opts['--assignee']) send('POST', `issues/${pull.number}/assignees`, { assignees: opts['--assignee'] })
      console.log(pull.html_url)
      break
    }
    case 'pr edit': editItem(number(), 'pulls'); break
    case 'pr diff': {
      const n = number()
      if (opts['--name-only']) console.log(pages(`pulls/${n}/files`).map(f => f.filename).join('\n'))
      else process.stdout.write(call(['-H', 'Accept: application/vnd.github.diff', `repos/${repo}/pulls/${n}`]))
      break
    }
    case 'pr checks': {
      const { head } = get(`pulls/${number()}`)
      const runs = pages(`commits/${head.sha}/check-runs`, Infinity, undefined, page => page.check_runs)
        .map(c => ({ name: c.name, state: c.conclusion ?? c.status, link: c.details_url ?? c.html_url, workflow: '' }))
      const statuses = get(`commits/${head.sha}/status?per_page=${PAGE}`).statuses.map(s => ({ name: s.context, state: s.state, link: s.target_url, workflow: '' }))
      const checks = [...runs, ...statuses].map(c => ({ ...c, bucket: bucket(c.state), state: c.state.toUpperCase() }))
      if (!checks.length) { console.error(`no checks reported on the '${head.ref}' branch`); return 1 }
      if (opts['--json']?.split(',').includes('workflow')) throw new UsageError('pr checks: JSON field "workflow" is not supported in cloud sessions; use gh api (REST)')
      print(opts['--json'] ? checks.map(c => pick(c, opts['--json'].split(','), CHECK)) : checks, all => all.map(c => `${c.name}\t${c.bucket}\t${c.link}`).join('\n'))
      // gh's exit codes: 1 a check failed, 8 checks pending
      return checks.some(c => ['fail', 'cancel'].includes(c.bucket)) ? 1 : checks.some(c => c.bucket === 'pending') ? 8 : 0
    }
    case 'pr merge': {
      const n = number()
      const methods = ['merge', 'squash', 'rebase'].filter(m => opts[`--${m}`])
      if (methods.length !== 1) throw new UsageError('pr merge: name one of --merge, --squash, --rebase')
      const { head } = get(`pulls/${n}`)
      const gate = join(git('rev-parse', '--show-toplevel'), '.claude/hooks/e2e-before-merge.sh')
      if (existsSync(gate)) {
        const input = JSON.stringify({ tool_input: { command: `gh pr merge ${n} --${methods[0]} -R ${repo}` } })
        const checked = spawnSync('bash', [gate], { input, stdio: ['pipe', 'inherit', 'inherit'] })
        if (checked.status !== 0) { console.error(`gh pr merge: the E2E gate refused PR #${n}; not merged`); return 2 }
      }
      // The gate tested this head: a push during the run must not slip through
      send('PUT', `pulls/${n}/merge`, { merge_method: methods[0], sha: opts['--match-head-commit'] ?? head.sha })
      console.log(`Merged pull request ${repo}#${n}`)
      break
    }
    case 'label create': {
      const [name] = args
      const data = { color: opts['--color'] ?? 'ededed', description: opts['--description'] ?? '' }
      const exists = pages('labels').some(l => l.name.toLowerCase() === name?.toLowerCase())
      if (!name) throw new UsageError('label create: needs a name')
      if (exists && !opts['--force']) throw new Error(`label with name "${name}" already exists; use --force to update it`)
      if (exists) send('PATCH', `labels/${encodeURIComponent(name)}`, data)
      else send('POST', 'labels', { name, ...data })
      break
    }
    case 'label list': print(pages('labels', limit).map(l => pick(l, opts['--json']?.split(',') ?? ['name', 'description', 'color'], LABEL)), all => all.map(l => `${l.name}\t${l.description}\t#${l.color}`).join('\n')); break
    case 'repo view': print(pick(JSON.parse(call([`repos/${repo}`])), opts['--json']?.split(',') ?? ['nameWithOwner', 'url'], REPO), r => `${r.nameWithOwner}\n${r.url}`); break
  }
  return 0
}

if (process.argv[1] && realpathSync(process.argv[1]) === SELF) {
  try {
    process.exitCode = run(realGh(), process.argv.slice(2))
  } catch (error) {
    console.error(`gh: ${error instanceof Error ? error.message : error}`)
    process.exitCode = error instanceof UsageError ? 64 : 1
  }
}
