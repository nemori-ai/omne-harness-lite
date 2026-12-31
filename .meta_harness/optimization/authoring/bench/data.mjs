// Where the tasks are: the topic's folder in the private data repository, at the commit the pin names.
// A set is read only after the checkout's HEAD equals the pin and every file equals the manifest.
// `pack` writes the compressed sets and the manifest from plain files: node data.mjs pack <plain dir> <topic folder>
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync, gzipSync } from 'node:zlib'

const HERE = dirname(fileURLToPath(import.meta.url))
export const TOPIC = resolve(HERE, '..')
/** The sets by the names the acceptance criteria use, each a subset and a split of the data card. */
export const SETS = {
  dev: ['single', 'tuning'],
  heldout: ['single', 'holdout'],
  stress: ['stress', 'tuning'],
  'heldout-stress': ['stress', 'holdout'],
  late: ['late', 'fresh'],
  // One task for each way of writing no task of the others stands on.
  ways: ['ways', 'tuning'],
}
const fileOf = ([subset, split]) => join(subset, `${subset}.${split}.jsonl.gz`)
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const git = (cwd, args) => spawnSync('git', args, { cwd, encoding: 'utf8' }).stdout.trim()

/** Every file under `root` but the manifest, by its path from `root`. */
function filesUnder(root, at = root) {
  return readdirSync(at)
    .sort()
    .flatMap(name => {
      const path = join(at, name)
      if (statSync(path).isDirectory()) return filesUnder(root, path)
      return relative(root, path) === 'manifest.json' ? [] : [relative(root, path)]
    })
}

/** The topic's folder in the checkout of the data repository; `unpinned` reads it as it stands, for writing tasks. */
export function dataFolder({ unpinned = false } = {}) {
  const pin = JSON.parse(readFileSync(join(TOPIC, 'data-pin.json'), 'utf8'))
  // A worktree's common directory is the main checkout's .git: the data repository is beside the main checkout.
  const main = dirname(resolve(HERE, git(HERE, ['rev-parse', '--git-common-dir'])))
  const checkout = resolve(
    process.env.OMNE_BENCHMARKS_DIR ?? join(main, '..', 'omne-harness-benchmarks'),
  )
  const folder = join(checkout, pin.path)
  if (unpinned) return folder
  const head = git(checkout, ['rev-parse', 'HEAD'])
  if (head !== pin.commit)
    throw new Error(
      `the data checkout is at ${head}, the pin names ${pin.commit}: check out the pin`,
    )
  const manifest = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8'))
  for (const [path, told] of Object.entries(manifest.files)) {
    const bytes = readFileSync(join(folder, path))
    if (bytes.subarray(0, 40).toString('latin1').startsWith('version https://git-lfs'))
      throw new Error(`${path} is a Git LFS pointer: pull the files of this topic`)
    if (sha(bytes) !== told.sha256) throw new Error(`${path} does not equal the manifest`)
  }
  return folder
}

/** The tasks of one set, each with the folder its check and seed are read from. */
export function tasksOf(set, folder) {
  if (SETS[set] === undefined)
    throw new Error(`no set ${set}: one of ${Object.keys(SETS).join(', ')}`)
  const file = join(folder, fileOf(SETS[set]))
  if (!existsSync(file)) return []
  return gunzipSync(readFileSync(file))
    .toString('utf8')
    .split('\n')
    .filter(line => line.trim() !== '')
    .map(line => JSON.parse(line))
}

function pack(plain, folder) {
  for (const [set, place] of Object.entries(SETS)) {
    const from = join(plain, `${set}.jsonl`)
    if (!existsSync(from)) continue
    const lines = readFileSync(from, 'utf8')
      .split('\n')
      .filter(line => line.trim() !== '')
    const ids = lines.map(line => JSON.parse(line).id)
    const twice = ids.filter((id, at) => ids.indexOf(id) !== at)
    if (twice.length > 0) throw new Error(`${set}: the id ${twice[0]} is there twice`)
    mkdirSync(join(folder, place[0]), { recursive: true })
    // mtime 0 in the header, so the same lines give the same bytes.
    const packed = gzipSync(`${lines.join('\n')}\n`, { level: 9 })
    packed.writeUInt32LE(0, 4)
    writeFileSync(join(folder, fileOf(place)), packed)
  }
  const files = Object.fromEntries(
    filesUnder(folder).map(path => {
      const bytes = readFileSync(join(folder, path))
      const lines = path.endsWith('.jsonl.gz')
        ? {
            lines: gunzipSync(bytes)
              .toString('utf8')
              .split('\n')
              .filter(line => line !== '').length,
          }
        : {}
      return [path, { sha256: sha(bytes), bytes: bytes.length, ...lines }]
    }),
  )
  writeFileSync(join(folder, 'manifest.json'), `${JSON.stringify({ files }, null, 1)}\n`)
  return Object.keys(files).length
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [verb, plain, folder] = process.argv.slice(2)
  if (verb !== 'pack' || plain === undefined || folder === undefined) {
    console.error(
      'usage: node data.mjs pack <plain dir with <set>.jsonl> <topic folder of the data checkout>',
    )
    process.exit(2)
  }
  console.log(`${String(pack(resolve(plain), resolve(folder)))} files in the manifest`)
}
