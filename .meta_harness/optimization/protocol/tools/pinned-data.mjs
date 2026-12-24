#!/usr/bin/env node
// The data of one topic at the commit its data-pin.json names, in a checkout of its own: topics pin different commits,
// so one shared checkout fits at most one of them. Prints the directory to give as OMNE_BENCHMARKS_DIR.
// usage: node pinned-data.mjs <topic>
//   OMNE_BENCHMARKS_REPO  the clone the checkouts are made from (default: omne-harness-benchmarks beside the main checkout)
//   OMNE_BENCHMARKS_PINS  where they are put (default: omne-harness-benchmarks-pins beside that clone)
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
export const AREA = resolve(HERE, '../..')
const git = (dir, ...args) =>
  execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

function clone() {
  if (process.env.OMNE_BENCHMARKS_REPO) return resolve(process.env.OMNE_BENCHMARKS_REPO)
  const main = dirname(git(AREA, 'rev-parse', '--path-format=absolute', '--git-common-dir'))
  return resolve(main, '..', 'omne-harness-benchmarks')
}

export function pinnedData(topic) {
  const pin = JSON.parse(readFileSync(join(AREA, topic, 'data-pin.json'), 'utf8'))
  const from = clone()
  if (!existsSync(from)) throw new Error(`no clone of ${pin.repo} at ${from}; set OMNE_BENCHMARKS_REPO`)
  const pins = resolve(process.env.OMNE_BENCHMARKS_PINS ?? `${from}-pins`)
  const at = join(pins, `${topic}@${pin.commit.slice(0, 10)}`)
  if (!existsSync(at)) {
    try {
      git(from, 'cat-file', '-e', `${pin.commit}^{commit}`)
    } catch {
      git(from, 'fetch', '--quiet', 'origin')
    }
    execFileSync('git', ['-C', from, 'worktree', 'add', '--detach', at, pin.commit], {
      stdio: ['ignore', 'ignore', 'pipe'],
      env: { ...process.env, GIT_LFS_SKIP_SMUDGE: '1' },
    })
  }
  git(at, 'lfs', 'pull', '--include', `${pin.path}/**`)
  const head = git(at, 'rev-parse', 'HEAD')
  if (head !== pin.commit) throw new Error(`${at} is at ${head}, not at the pin ${pin.commit}`)
  const changed = git(at, 'status', '--porcelain', '--', pin.path)
  if (changed !== '') throw new Error(`${at} was changed:\n${changed}`)
  return at
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [topic] = process.argv.slice(2)
  if (topic === undefined) {
    console.error('usage: node pinned-data.mjs <topic>')
    process.exit(2)
  }
  console.log(pinnedData(topic))
}
