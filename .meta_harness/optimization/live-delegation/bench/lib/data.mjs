// Loads a split of `live-delegation` straight from the pinned `omne-harness-benchmarks` checkout, enforcing the two
// rules in `omne-harness-benchmarks/README.md`: HEAD must equal `data-pin.json`'s commit, and every file in
// `manifest.json` must be materialised (not a Git LFS pointer) and match its recorded sha256.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'

const here = dirname(fileURLToPath(import.meta.url))
const defaultTopicDir = resolve(here, '..', '..')
const LFS_POINTER = 'version https://git-lfs.github.com/spec/v1'
const sha = buf => createHash('sha256').update(buf).digest('hex')

export function resolveBenchmarksRepo(topicDir = defaultTopicDir) {
  if (process.env.OMNE_BENCHMARKS_DIR) return resolve(process.env.OMNE_BENCHMARKS_DIR)
  // Walk up from topicDir (works both in the main checkout and inside `.worktrees/<name>`).
  const candidate = resolve(topicDir, '..', '..', '..', '..', 'omne-harness-benchmarks')
  if (existsSync(join(candidate, '.git'))) return candidate
  const worktreeCandidate = resolve(
    topicDir,
    '..',
    '..',
    '..',
    '..',
    '..',
    '..',
    'omne-harness-benchmarks',
  )
  if (existsSync(join(worktreeCandidate, '.git'))) return worktreeCandidate
  throw new Error('cannot locate omne-harness-benchmarks; set OMNE_BENCHMARKS_DIR')
}

export function verifyPinnedDataset(
  topicDir = defaultTopicDir,
  benchmarksDir = resolveBenchmarksRepo(topicDir),
) {
  const pinFile = join(topicDir, 'data-pin.json')
  const pin = JSON.parse(readFileSync(pinFile, 'utf8'))
  const head = execFileSync('git', ['-C', benchmarksDir, 'rev-parse', 'HEAD'], {
    encoding: 'utf8',
  }).trim()
  if (head !== pin.commit) {
    throw new Error(`benchmarks HEAD ${head} !== pinned commit ${pin.commit} in ${pinFile}`)
  }
  const dataDir = join(benchmarksDir, pin.path)
  const manifest = JSON.parse(readFileSync(join(dataDir, 'manifest.json'), 'utf8'))
  for (const [rel, meta] of Object.entries(manifest.files)) {
    const full = join(dataDir, rel)
    if (!existsSync(full)) throw new Error(`missing dataset file: ${rel}`)
    const buf = readFileSync(full)
    if (buf.subarray(0, LFS_POINTER.length).toString('utf8') === LFS_POINTER) {
      throw new Error(`Git LFS pointer not pulled: ${rel}`)
    }
    const actual = sha(buf)
    if (actual !== meta.sha256) {
      throw new Error(`sha256 mismatch on ${rel}: got ${actual}, expected ${meta.sha256}`)
    }
  }
  return { pin, dataDir, audioDir: join(dataDir, 'audio'), manifest }
}

export function loadSplitScripts(split, topicDir = defaultTopicDir, benchmarksDir) {
  const { dataDir, audioDir, pin } = verifyPinnedDataset(topicDir, benchmarksDir)
  const rel = `scripts/${split}.jsonl.gz`
  const text = gunzipSync(readFileSync(join(dataDir, rel))).toString('utf8')
  const scripts = text
    .split('\n')
    .filter(Boolean)
    .map(l => JSON.parse(l))
  return { scripts, audioDir, dataDir, pin }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { pin, manifest } = verifyPinnedDataset(
    process.argv[2] ? resolve(process.argv[2]) : defaultTopicDir,
  )
  console.log(
    `verified ${pin.repo}@${pin.commit.slice(0, 10)} (${Object.keys(manifest.files).length} files match sha256)`,
  )
}
