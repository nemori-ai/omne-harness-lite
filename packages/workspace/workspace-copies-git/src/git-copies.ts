import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  ChangeSide,
  FileMerge,
  FileMerger,
  FileVersions,
} from '@omne-harness/workspace-contract'
import type { LineSpan } from '@omne-harness/line-changes'
import { hunksOf, linesOf, stretchesOf, textAt, type Stretch } from './changed-lines.ts'
import { findGit, runGit, type Git, type GitRun } from './git-command.ts'

export type GitCopiesOptions = Readonly<{
  /** What is merged is written here for as long as it takes, readable by this user only. */
  scratchDirectory: string
  /** An absolute path; without it, the places a system keeps its git in. */
  git?: string
  timeoutMs?: number
}>

const TIMEOUT_MS = 10_000
/** Of one content. All three are held whole while they are merged. */
const MOST_BYTES = 32 * 1024 * 1024
const FILE = 'f'
const SIDES = ['base', 'left', 'right'] as const
const MERGED = 0
const CLASHED = 1

/** `-c` and not a file: nothing on the disk has a say in how it merges. */
const SETTINGS = ['-c', 'core.hooksPath=', '-c', 'gc.auto=0', '-c', 'core.autocrlf=false']

const committed = (side: string, content: Uint8Array): readonly Uint8Array[] => [
  Buffer.from(
    `commit refs/heads/${side}\ncommitter omne <> 0 +0000\ndata 0\nM 100644 inline ${FILE}\ndata ${content.byteLength}\n`,
  ),
  content,
  Buffer.from('\n'),
]

type Repository = (args: readonly string[], input?: Buffer) => Promise<GitRun>

async function succeeded(running: Promise<GitRun>): Promise<GitRun> {
  const run = await running
  if (run.code !== 0) throw new Error(run.stderr.trim() || `git ended with ${run.code}`)
  return run
}

const mergedSpans = (stretches: readonly Stretch[]) => {
  let grown = 0
  return stretches.map(stretch => {
    const from = stretch.by === 'right' ? stretch.right : stretch.left
    const merged: LineSpan = { start: stretch.base.start + grown, count: from.count }
    grown += from.count - stretch.base.count
    return { stretch, merged }
  })
}

const changedBy = ({ base, left, right }: Stretch, by: ChangeSide) => ({ base, left, right, by })

async function changesIn(repository: Repository, versions: FileVersions) {
  const [left, right] = await Promise.all(
    (['left', 'right'] as const).map(async side => {
      const asMerged = ['--histogram', '--no-indent-heuristic', '--text', '-U0']
      const run = await succeeded(repository(['diff', ...asMerged, 'base', side, '--', FILE]))
      return { hunks: hunksOf(run.stdout.toString('latin1')), lines: linesOf(versions[side]) }
    }),
  )
  return left === undefined || right === undefined ? [] : stretchesOf(left, right)
}

/** Which side each change came from is worked out beside git, so it has to add up to what git made of it. */
function addsUp(
  content: Buffer,
  versions: FileVersions,
  changes: Extract<FileMerge, { kind: 'merged' }>['changes'],
): boolean {
  const [base, left, right] = SIDES.map(side => linesOf(versions[side]))
  if (base === undefined || left === undefined || right === undefined) return false
  const parts: Uint8Array[] = []
  let at = 0
  for (const change of changes) {
    parts.push(textAt(base, { start: at, count: change.base.start - at }))
    parts.push(change.by === 'right' ? textAt(right, change.right) : textAt(left, change.left))
    at = change.base.start + change.base.count
  }
  parts.push(textAt(base, { start: at, count: base.length - at }))
  return Buffer.concat(parts).equals(content)
}

async function merge(repository: Repository, versions: FileVersions): Promise<FileMerge> {
  await succeeded(repository(['init', '--quiet', '--bare', '--template=', '.']))
  const input = Buffer.concat(SIDES.flatMap(side => committed(side, versions[side])))
  await succeeded(repository(['fast-import', '--quiet'], input))
  const [merging, stretches] = await Promise.all([
    repository(['merge-tree', '--write-tree', '-z', '--merge-base=base', 'left', 'right']),
    changesIn(repository, versions),
  ])
  const said = merging.stdout.toString('latin1')
  if (merging.code === CLASHED) {
    if (said.includes('\0CONFLICT (binary)\0')) return { kind: 'not-lines' }
    const overlaps = stretches.filter(({ by }) => by === 'neither')
    if (overlaps.length === 0) throw new Error('git found an overlap where the changes have none')
    return {
      kind: 'overlapping',
      overlaps: overlaps.map(({ base, left, right }) => ({ base, left, right })),
      changes: stretches.flatMap(each => (each.by === 'neither' ? [] : [changedBy(each, each.by)])),
    }
  }
  if (merging.code !== MERGED) throw new Error(merging.stderr.trim())
  const [tree] = said.split('\0')
  const { stdout: content } = await succeeded(repository(['cat-file', 'blob', `${tree}:${FILE}`]))
  const changes = mergedSpans(stretches).flatMap(({ stretch, merged }) =>
    stretch.by === 'neither' ? [] : [{ ...changedBy(stretch, stretch.by), merged }],
  )
  if (!addsUp(content, versions, changes))
    throw new Error('the changes do not add up to what git merged')
  return { kind: 'merged', content: Uint8Array.from(content), changes }
}

export function createGitCopies(options: GitCopiesOptions): FileMerger {
  const { scratchDirectory, timeoutMs = TIMEOUT_MS } = options
  let known: Git | undefined

  async function inScratch<T>(work: (directory: string) => Promise<T>): Promise<T> {
    await mkdir(scratchDirectory, { recursive: true, mode: 0o700 })
    const directory = await mkdtemp(join(scratchDirectory, 'merge-'))
    try {
      return await work(directory)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  }

  return {
    async mergeFile(versions) {
      const longest = Math.max(...SIDES.map(side => versions[side].byteLength))
      if (longest > MOST_BYTES)
        return {
          kind: 'unsupported',
          reason: `Merging takes files of ${MOST_BYTES} bytes at most; this one has ${longest}.`,
        }
      try {
        return await inScratch(async directory => {
          const within = { directory, timeoutMs }
          const git = known ?? (await findGit(options.git, within))
          if (git.kind === 'unsupported') return git
          known = git
          return merge(
            (args, input) =>
              runGit(git, {
                settings: SETTINGS,
                args,
                ...within,
                ...(input !== undefined && { input }),
              }),
            versions,
          )
        })
      } catch (error) {
        // It may have been removed or replaced: looked for again the next time.
        known = undefined
        return {
          kind: 'unavailable',
          reason: error instanceof Error ? error.message : String(error),
        }
      }
    },
  }
}
