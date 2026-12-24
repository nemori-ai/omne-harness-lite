#!/usr/bin/env node
// The data of one topic, as its data-pin.json says, in a folder of its own. Prints the directory to give as
// OMNE_BENCHMARKS_DIR; the data is in the folder of it that is called like the topic.
// - A pin with a `commit`: that commit. Topics pin different ones, so one shared checkout fits at most one of them.
// - A pin that says `follow`: what the research repository has on that branch now, linked file by file, never copied:
//   what the research settled is what the product is measured with. The sources the research repository leaves out
//   because they are private are linked in beside it from the private repository. What it keeps sealed stays sealed.
//   `from.json` beside the data says which commits these are: a run writes that down with its results.
// usage: node pinned-data.mjs <topic>
//   OMNE_BENCHMARKS_REPO, OMNE_RESEARCH_REPO  the clones (default: beside the main checkout)
//   OMNE_BENCHMARKS_PINS                      where the folders are put (default: omne-harness-benchmarks-pins there)
//   OMNE_RESEARCH_COMMIT                      this commit instead of the branch, to repeat an earlier run
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'

const HERE = dirname(fileURLToPath(import.meta.url))
export const AREA = resolve(HERE, '../..')
const git = (dir, ...args) =>
  execFileSync('git', ['-C', dir, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()

const beside = () =>
  dirname(dirname(git(AREA, 'rev-parse', '--path-format=absolute', '--git-common-dir')))
const CLONES = {
  'nemori-ai/omne-harness-benchmarks': process.env.OMNE_BENCHMARKS_REPO,
  'nemori-ai/omne-context-engineering-research': process.env.OMNE_RESEARCH_REPO,
}

function cloneOf(repo) {
  const at = resolve(CLONES[repo] ?? join(beside(), basename(repo)))
  if (!existsSync(at)) throw new Error(`no clone of ${repo} at ${at}`)
  return at
}

const pins = () => resolve(process.env.OMNE_BENCHMARKS_PINS ?? join(beside(), 'omne-harness-benchmarks-pins'))

/** A checkout of `repo` at `commit` with the large files of `path`; nobody else works in it. */
function checkoutAt(repo, commit, path, name) {
  const from = cloneOf(repo)
  const at = join(pins(), `${name}@${commit.slice(0, 10)}`)
  if (!existsSync(at)) {
    try {
      git(from, 'cat-file', '-e', `${commit}^{commit}`)
    } catch {
      git(from, 'fetch', '--quiet', 'origin')
    }
    execFileSync('git', ['-C', from, 'worktree', 'add', '--detach', at, commit], {
      stdio: ['ignore', 'ignore', 'pipe'],
      env: { ...process.env, GIT_LFS_SKIP_SMUDGE: '1' },
    })
  }
  git(at, 'lfs', 'pull', '--include', `${path}/**`)
  const head = git(at, 'rev-parse', 'HEAD')
  if (head !== commit) throw new Error(`${at} is at ${head}, not at ${commit}`)
  const changed = git(at, 'status', '--porcelain', '--', path)
  if (changed !== '') throw new Error(`${at} was changed:\n${changed}`)
  return at
}

/** The last commit of the branch that touched the data: other work in the repository gives the data no new name. */
function newest({ repo, path, follow }) {
  if (process.env.OMNE_RESEARCH_COMMIT) return git(cloneOf(repo), 'rev-parse', process.env.OMNE_RESEARCH_COMMIT)
  const from = cloneOf(repo)
  git(from, 'fetch', '--quiet', 'origin', follow)
  return git(from, 'log', '-1', '--format=%H', `origin/${follow}`, '--', path)
}

const filesOf = root =>
  readdirSync(root, { recursive: true, withFileTypes: true })
    .filter(each => each.isFile())
    .map(each => join(each.parentPath, each.name).slice(root.length + 1))
    .sort()

const linesOf = bytes => bytes.toString('utf8').split('\n').filter(line => line.trim() !== '')

/** The rows about the private sources, added to a label file the research repository keeps without them. */
export function withPrivateRows(name, open, whole, isPrivate) {
  if (name.endsWith('.json')) {
    const [kept, all] = [open, whole].map(bytes => JSON.parse(bytes.toString('utf8')))
    const added = Object.entries(all).filter(([id]) => isPrivate(id))
    return Buffer.from(`${JSON.stringify({ ...kept, ...Object.fromEntries(added) }, null, 1)}\n`)
  }
  const zipped = name.endsWith('.gz')
  const [kept, all] = [open, whole].map(bytes => linesOf(zipped ? gunzipSync(bytes) : bytes))
  const text = `${[...kept, ...all.filter(line => isPrivate(JSON.parse(line).id))].join('\n')}\n`
  return zipped ? gzipSync(text) : Buffer.from(text)
}

/** Label files that name rows, which the research repository keeps without the private ones. */
const LABELS = ['labels/exam-probes.jsonl.gz', 'labels/difficulty.jsonl', 'labels/splits.json']

function followed(topic, pin) {
  const commit = newest(pin)
  const open = join(checkoutAt(pin.repo, commit, pin.path, 'research'), pin.path)
  const hidden = pin.private
  const closed = join(checkoutAt(hidden.repo, hidden.commit, hidden.path, `${topic}-private`), hidden.path)
  const at = join(pins(), `${topic}@${commit.slice(0, 10)}+${hidden.commit.slice(0, 10)}`)
  if (existsSync(join(at, topic, 'from.json'))) return at
  const files = filesOf(open)
  const sealed = files.filter(name => name.endsWith('.sealed'))
  const ofPrivate = name => hidden.sources.some(source => basename(name).startsWith(`${source}.`))
  const doubled = files.filter(ofPrivate)
  if (doubled.length > 0) throw new Error(`the research repository has a private source itself: ${doubled.join(', ')}`)
  const splits = JSON.parse(readFileSync(join(closed, 'labels/splits.json'), 'utf8'))
  const isPrivate = id =>
    hidden.sources.some(source => String(id).startsWith(`${source}/`)) && splits[id] !== 'holdout'
  mkdirSync(pins(), { recursive: true })
  const made = mkdtempSync(join(pins(), '.making-'))
  const put = (name, from) => {
    mkdirSync(dirname(join(made, topic, name)), { recursive: true })
    symlinkSync(from, join(made, topic, name))
  }
  for (const name of files)
    if (!name.endsWith('.sealed') && !LABELS.includes(name)) put(name, join(open, name))
  for (const name of filesOf(closed))
    if (ofPrivate(name) && !name.includes('.holdout.')) put(name, join(closed, name))
  mkdirSync(join(made, topic, 'labels'), { recursive: true })
  for (const name of LABELS)
    writeFileSync(
      join(made, topic, name),
      withPrivateRows(name, readFileSync(join(open, name)), readFileSync(join(closed, name)), isPrivate),
    )
  writeFileSync(
    join(made, topic, 'from.json'),
    `${JSON.stringify({ research: { repo: pin.repo, path: pin.path, commit }, private: hidden, sealed }, null, 1)}\n`,
  )
  rmSync(at, { recursive: true, force: true })
  renameSync(made, at)
  return at
}

export function pinnedData(topic) {
  const pin = JSON.parse(readFileSync(join(AREA, topic, 'data-pin.json'), 'utf8'))
  return pin.follow === undefined
    ? checkoutAt(pin.repo, pin.commit, pin.path, topic)
    : followed(topic, pin)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [topic] = process.argv.slice(2)
  if (topic === undefined) {
    console.error('usage: node pinned-data.mjs <topic>')
    process.exit(2)
  }
  console.log(pinnedData(topic))
}
