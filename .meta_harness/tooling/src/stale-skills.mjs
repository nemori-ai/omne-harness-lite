// SessionStart hook for Claude Code: name the worktrees under the main checkout's
// `.worktrees/` whose skill copies may be stale. Claude Code loads the skills of a
// nested `.claude/skills/` once the session touches files there, and it re-attaches
// invoked skills after compaction, so a session can read an old copy.
//
// A worktree is listed when it has a skill projection (`.claude/skills/`) and one of these holds:
// - its branch no longer exists;
// - its branch tip (or detached HEAD) is a strict ancestor of the main checkout's HEAD: merged, or created
//   from an older base with no commits of its own (the printed reason states only the ancestry);
// - Git no longer registers the directory as a worktree.
// The session's own checkout is never listed there. It gets a line of its own when a file of a skill
// source (`.meta_harness/agents/skills/<name>/canonical/`) and its projected copy (`.claude/skills/<name>/`)
// differ: the copy was generated before the source changed, so the session would load old text.
//
// The hook is read-only. It prints one line for each of the two, or nothing. Any error prints nothing and exits 0.
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'

const REPOSITORY_KEYS = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_COMMON_DIR',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_NAMESPACE',
  'GIT_SHALLOW_FILE',
]

function gitEnv() {
  const env = { ...process.env }
  for (const key of REPOSITORY_KEYS) delete env[key]
  return env
}

const env = gitEnv()

function git(cwd, args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', env })
  if (result.error || result.status === null) throw new Error(`git ${args[0]} did not run`)
  return { ok: result.status === 0, out: result.stdout.trim() }
}

function required(cwd, args) {
  const result = git(cwd, args)
  if (!result.ok) throw new Error(`git ${args.join(' ')} failed`)
  return result.out
}

function canonical(path) {
  const real = realpathSync.native(path)
  return process.platform === 'win32' ? real.toLowerCase() : real
}

function isDirectory(path) {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function sessionDirectory() {
  let payload = {}
  try {
    payload = JSON.parse(readFileSync(0, 'utf8'))
  } catch {
    payload = {}
  }
  const cwd =
    payload && typeof payload.cwd === 'string' && isAbsolute(payload.cwd) ? payload.cwd : undefined
  return cwd && isDirectory(cwd) ? cwd : process.cwd()
}

// `git worktree list --porcelain`: records split by blank lines, one `key value` per line.
function registeredWorktrees(main) {
  const records = new Map()
  for (const block of required(main, ['worktree', 'list', '--porcelain']).split(/\r?\n\r?\n/)) {
    const record = {}
    for (const line of block.split(/\r?\n/)) {
      const space = line.indexOf(' ')
      const key = space < 0 ? line : line.slice(0, space)
      record[key] = space < 0 ? true : line.slice(space + 1)
    }
    if (typeof record.worktree !== 'string') continue
    try {
      records.set(canonical(record.worktree), record)
    } catch {
      // The registered path is gone. Its directory, if any, is not under `.worktrees/` any more.
    }
  }
  return records
}

function staleReason(main, mainHead, record) {
  if (!record) return '工作树已不在 Git 登记中'
  let tip = typeof record.HEAD === 'string' ? record.HEAD : undefined
  const named = typeof record.branch === 'string'
  if (named) {
    const branch = git(main, ['rev-parse', '--verify', '--quiet', `${record.branch}^{commit}`])
    if (!branch.ok) return '分支已删除'
    tip = branch.out
  }
  if (!mainHead || !tip || tip === mainHead) return undefined
  // An ancestor is either merged or made from an older base with no commits of its own; Git cannot tell which.
  const behind = git(main, ['merge-base', '--is-ancestor', tip, mainHead])
  if (!behind.ok) return undefined
  return named ? '分支头是主检出 HEAD 的祖先' : '分离的 HEAD 是主检出 HEAD 的祖先'
}

function staleWorktrees(cwd) {
  const top = required(cwd, ['rev-parse', '--show-toplevel'])
  const main = dirname(resolve(top, required(top, ['rev-parse', '--git-common-dir'])))
  const parent = join(main, '.worktrees')
  if (!isDirectory(parent)) return []
  const own = canonical(top)
  const head = git(main, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])
  const mainHead = head.ok ? head.out : undefined
  const records = registeredWorktrees(main)
  const stale = []
  for (const name of readdirSync(parent).sort()) {
    const directory = join(parent, name)
    if (!isDirectory(directory) || !isDirectory(join(directory, '.claude', 'skills'))) continue
    const key = canonical(directory)
    if (key === own) continue
    const reason = staleReason(main, mainHead, records.get(key))
    if (reason) stale.push(`.worktrees/${name}（${reason}）`)
  }
  return stale
}

// Every file under a skill's source, relative to it.
function sourceFiles(directory, prefix = '') {
  const files = []
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`
    if (entry.isDirectory()) files.push(...sourceFiles(join(directory, entry.name), path))
    else if (entry.isFile()) files.push(path)
  }
  return files
}

// A skill that was never projected here is not listed: nothing old can be loaded from it.
function staleProjections(cwd) {
  const top = required(cwd, ['rev-parse', '--show-toplevel'])
  const sources = join(top, '.meta_harness', 'agents', 'skills')
  const copies = join(top, '.claude', 'skills')
  if (!isDirectory(sources) || !isDirectory(copies)) return []
  const stale = []
  for (const name of readdirSync(sources).sort()) {
    const source = join(sources, name, 'canonical')
    const copy = join(copies, name)
    if (!isDirectory(source) || !isDirectory(copy)) continue
    const differs = sourceFiles(source).some(file => {
      try {
        return !readFileSync(join(source, file)).equals(readFileSync(join(copy, file)))
      } catch {
        return true
      }
    })
    if (differs) stale.push(name)
  }
  return stale
}

try {
  const cwd = sessionDirectory()
  const stale = staleWorktrees(cwd)
  const projections = staleProjections(cwd)
  let lines = ''
  if (stale.length)
    lines += `技能请从当前检出加载；以下工作树里的技能副本可能过期：${stale.join('、')}\n`
  if (projections.length)
    lines += `当前检出的技能投影与正文对不上，加载之前先重新生成（uv run --locked python .meta_harness/tooling/src/initialize_agents.py --project-root .）：${projections.join('、')}\n`
  process.stdout.write(lines)
} catch {
  // A broken hook never blocks the session and never prints a partial list.
}
process.exitCode = 0
