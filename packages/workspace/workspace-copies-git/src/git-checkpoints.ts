import { readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Checkpoints, CopyStore } from '@omne-harness/workspace-contract'
import { createGitCopies, type GitCopiesOptions } from './git-copies.ts'
import { lay, missing, takeDown } from './laying.ts'
import { compose, merge } from './merging.ts'
import {
  answering,
  expectKept,
  gitFinder,
  heldRefs,
  hold,
  nameOf,
  openRepository,
  type PrivateRepository,
} from './private-repository.ts'
import { compare, read } from './reading.ts'
import { record } from './recording.ts'

export type GitCheckpointsOptions = GitCopiesOptions &
  Readonly<{
    /** The checkpoints of every workspace. Several processes may use it at the same time. */
    repositoriesDirectory: string
    /** Copies are laid out below it, and nowhere else. */
    copiesDirectory: string
    /** For one command of git: the first checkpoint of a large directory is one. */
    checkpointTimeoutMs?: number
  }>

const TIMEOUT_MS = 10 * 60_000
/** What no line holds may belong to an operation of another process that has not come to holding it. */
const UNHELD_MS = 60 * 60_000
const LEFTOVER = /^(?:scratch|making)-/u

/** What was made aside by a process that stopped before it took it away again. */
async function clearLeftovers({ place }: PrivateRepository): Promise<void> {
  const before =
    /* wall-clock: internal-name -- compared with the times of the store's own files */ Date.now() -
    UNHELD_MS
  for (const name of (await readdir(place)).filter(each => LEFTOVER.test(each))) {
    const found = await stat(join(place, name)).catch(missing)
    if (found !== null && found.mtimeMs < before)
      await rm(join(place, name), { recursive: true, force: true })
  }
}

async function bytesIn(repository: PrivateRepository): Promise<number> {
  const said = (await repository.git(['count-objects', '-v'])).stdout.toString('utf8')
  const sizes = [...said.matchAll(/^size(?:-pack|-garbage)?: (\d+)$/gmu)]
  return sizes.reduce((all, [, kib]) => all + Number(kib) * 1024, 0)
}

async function reclaim(repository: PrivateRepository) {
  await clearLeftovers(repository)
  const before = await bytesIn(repository)
  await repository.git(['gc', '--quiet', '--no-cruft', `--prune=${UNHELD_MS / 60_000}.minutes.ago`])
  const bytes = Math.max(0, before - (await bytesIn(repository)))
  return { kind: 'reclaimed', bytes } as const
}

async function release(
  repository: PrivateRepository,
  line: string,
  checkpoints: Parameters<Checkpoints['release']>[1],
) {
  const held = await heldRefs(repository, line)
  const wanted = held.filter(ref => checkpoints?.some(each => ref.endsWith(`/${each}`)) ?? true)
  const input = Buffer.from(wanted.map(ref => `delete ${ref}\0\0`).join(''))
  if (wanted.length > 0) await repository.git(['update-ref', '--stdin', '-z'], { input })
  return { kind: 'released' } as const
}

export function createGitCheckpoints(options: GitCheckpointsOptions): CopyStore {
  const { repositoriesDirectory, copiesDirectory } = options
  const within = {
    repositoriesDirectory,
    timeoutMs: options.checkpointTimeoutMs ?? TIMEOUT_MS,
    ...(options.git !== undefined && { git: options.git }),
  }
  const merger = createGitCopies(options)
  const findIt = gitFinder(within)

  function checkpointsOf(workspace: string): Checkpoints {
    const open = async () => openRepository(within, await findIt(), nameOf(workspace))
    const inIt = <T>(work: (repository: PrivateRepository) => Promise<T>) =>
      answering(async () => work(await open()))
    return {
      record: (asked, signal) => inIt(repository => record(repository, asked, signal)),
      lay: asked => inIt(repository => lay(repository, copiesDirectory, asked)),
      takeDown: directory => inIt(repository => takeDown(repository, copiesDirectory, directory)),
      compare: (from, to) => inIt(repository => compare(repository, from, to)),
      merge: asked => inIt(repository => merge(repository, merger, asked)),
      compose: asked => inIt(repository => compose(repository, asked)),
      read: (checkpoint, path, mostBytes) =>
        inIt(repository => read(repository, checkpoint, path, mostBytes)),
      hold: (line, checkpoints) =>
        inIt(async repository => {
          await expectKept(repository, checkpoints)
          await hold(repository, line, checkpoints)
          return { kind: 'held' } as const
        }),
      release: (line, checkpoints) => inIt(repository => release(repository, line, checkpoints)),
      reclaim: () => inIt(reclaim),
    }
  }

  return {
    mergeFile: merger.mergeFile,
    checkpointsOf,
    support: async () => {
      const found = await answering(async () => {
        await findIt()
        return { kind: 'supported' } as const
      })
      if (found.kind === 'gone') throw new Error('nothing was asked for')
      return found
    },
  }
}
