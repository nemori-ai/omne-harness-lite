import { because, foldedPath } from '@omne-harness/workspace-contract'
import {
  copyFile,
  constants,
  lstat,
  mkdir,
  readdir,
  realpath,
  rename,
  stat,
  utimes,
  writeFile,
} from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type {
  CheckpointId,
  Checkpoints,
  Recorded,
  RelativePath,
} from '@omne-harness/workspace-contract'
import {
  entriesAt,
  indexEntries,
  isOtherRepository,
  partsOf,
  treeOf,
  withFiles,
} from './index-entries.ts'
import { changedAmong } from './submodules.ts'
import { keepIgnores, leftOutOf, patternsOf } from './left-out.ts'
import { ignoresOf, type PersonalPlaces } from './personal-ignores.ts'
import {
  checkpointOf,
  expectKept,
  isThere,
  lines,
  nameOf,
  unsupported,
  type PrivateRepository,
} from './private-repository.ts'

const LOCAL = '.omne.local'
/** Patterns and not the name: git takes a name that is ignored for one that was to be added, and fails. */
const NOT_LOCAL = ['.omne.loca[l]', '.omne.loca[l]/**'].map(each => `:(top,exclude,glob)${each}`)
const INTO_ONE_PACK = ['-c', 'core.bigFileThreshold=1']
const NO_COMMIT = /^error: '(.+?)\/?' does not have a commit checked out$/u
const NOT_TAKEN = /^error: unable to index file '(.+?)\/?'$/u

/** Whether two spellings of a name are one file here. Only looked at, by a name that is there. */
export async function foldsCase(directory: string): Promise<boolean> {
  const other = (name: string) =>
    name === name.toUpperCase() ? name.toLowerCase() : name.toUpperCase()
  const name = (await readdir(directory)).find(each => other(each) !== each)
  if (name === undefined) return process.platform !== 'linux'
  const [one, spelled] = await Promise.all(
    [name, other(name)].map(each =>
      lstat(join(directory, each), { bigint: true }).catch(() => null),
    ),
  )
  return one != null && spelled != null && one.ino === spelled.ino && one.dev === spelled.dev
}

const naming = (folds: boolean): readonly string[] => [
  '-c',
  `core.ignoreCase=${folds}`,
  '-c',
  `core.precomposeUnicode=${process.platform === 'darwin'}`,
  '-c',
  `core.fileMode=${process.platform !== 'win32'}`,
]

export const namingHere = async (directory: string) => naming(await foldsCase(directory))

const indexesOf = ({ place }: PrivateRepository): string => join(place, 'indexes')
export const indexOf = (repository: PrivateRepository, directory: string): string =>
  join(indexesOf(repository), nameOf(directory))

/** Git takes a file for unchanged when it was last written before the index was: the copy of an index must not look younger. */
async function copyOfIndex(from: string, to: string): Promise<void> {
  const { mtimeMs } = await stat(from)
  await copyFile(from, to, constants.COPYFILE_FICLONE)
  const before = Math.floor(mtimeMs / 1000) - 1
  await utimes(to, before, before)
}

const isLocal = (path: string): boolean => path === LOCAL || path.startsWith(`${LOCAL}/`)

type Tracked = ReturnType<typeof indexEntries>

async function trackedIn(repository: PrivateRepository, directory: string) {
  return indexEntries((await repository.theirs(directory, ['ls-files', '-s', '-z'])).stdout)
}

async function isOwnFile(root: string, path: string): Promise<boolean> {
  const parent = await realpath(join(root, dirname(path))).catch(() => null)
  if (parent !== join(root, dirname(path))) return false
  return lstat(join(root, path)).then(
    found => !found.isDirectory(),
    () => false,
  )
}

async function takeFiles(
  repository: PrivateRepository,
  directory: string,
  index: string,
  wanted: readonly string[],
  settings: readonly string[],
): Promise<void> {
  const root = await realpath(directory)
  const there = await Promise.all(wanted.map(path => isOwnFile(root, path)))
  const gone = wanted.filter((_, at) => !there[at])
  await dropFrom(repository, directory, index, gone)
  if (gone.length === wanted.length) return
  const paths = wanted.filter((_, at) => there[at]).map(path => `${path}\0`)
  await repository.git(['update-index', '--add', '--remove', '-z', '--stdin'], {
    index,
    settings,
    worksOn: directory,
    input: Buffer.from(paths.join('')),
  })
}

async function addAll(
  repository: PrivateRepository,
  directory: string,
  index: string,
  settings: readonly string[],
  leftOut: readonly string[],
  signal: AbortSignal | undefined,
): Promise<readonly string[]> {
  const paths = ['.', ...NOT_LOCAL, ...leftOut]
  const args = ['add', '--all', '--ignore-errors', '--pathspec-from-file=-', '--pathspec-file-nul']
  const run = await repository.ask(args, {
    index,
    settings: ['-c', 'advice.addEmbeddedRepo=false', ...settings],
    worksOn: directory,
    input: Buffer.from(paths.map(path => `${path}\0`).join('')),
    variables: { GIT_LITERAL_PATHSPECS: '0' },
    ...(signal !== undefined && { signal }),
  })
  if (run.code === 0) return []
  const said = run.stderr.split('\n').filter(line => /^(?:error|fatal): /u.test(line))
  const unborn = said.flatMap(line => NO_COMMIT.exec(line)?.[1] ?? [])
  const others = said.filter(line => {
    const path = NO_COMMIT.exec(line)?.[1] ?? NOT_TAKEN.exec(line)?.[1]
    return path === undefined || !unborn.includes(path)
  })
  if (unborn.length === 0 || others.length > 0)
    throw new Error(run.stderr.trim() || `git add ended with ${run.code}`)
  return unborn
}

async function dropFrom(
  repository: PrivateRepository,
  directory: string,
  index: string,
  paths: readonly string[],
): Promise<void> {
  if (paths.length === 0) return
  const input = Buffer.from(paths.map(path => `${path}\0`).join(''))
  const remove = ['update-index', '--force-remove', '-z', '--stdin']
  await repository.git(remove, { index, worksOn: directory, input })
}

/** What is kept of the last time may have files that came to be ignored since. A checkpoint never tells of the ones before it. */
async function dropIgnored(
  repository: PrivateRepository,
  directory: string,
  index: string,
  tracked: Tracked,
  settings: readonly string[],
): Promise<void> {
  const args = ['ls-files', '-z', '--cached', '--ignored', '--exclude-standard']
  const { stdout } = await repository.git(args, { index, settings, worksOn: directory })
  const theirs = new Set<string>(tracked.map(({ path }) => path))
  const ignored = lines(stdout).filter(path => !theirs.has(path))
  await dropFrom(repository, directory, index, ignored)
}

/** Where two spellings are one file git keeps the one it knows. Each is told as it is spelled on the disk, for that is a change as well. */
async function spellAsOnDisk(
  repository: PrivateRepository,
  directory: string,
  index: string,
  settings: readonly string[],
): Promise<void> {
  const args = ['ls-files', '-z', '--others', '--exclude-standard']
  const asOnDisk = [...settings, '-c', 'core.ignoreCase=false']
  const asked = { index, settings: asOnDisk, worksOn: directory }
  const { stdout } = await repository.git(args, asked)
  const others = lines(stdout)
  if (others.length === 0) return
  const known = indexEntries((await repository.git(['ls-files', '-s', '-z'], { index })).stdout)
  const spelled = new Map(others.map(path => [foldedPath(path), path]))
  const input = known.flatMap(({ path, state }) => {
    const now = spelled.get(foldedPath(path))
    if (now === undefined || now === path) return []
    const { mode, object } = partsOf(state)
    return [`0 ${'0'.repeat(40)}\t${path}\0`, `${mode} ${object}\t${now}\0`]
  })
  if (input.length === 0) return
  await repository.git(['update-index', '-z', '--index-info'], {
    index,
    input: Buffer.from(input.join('')),
  })
}

async function withIgnoredSince(
  repository: PrivateRepository,
  directory: string,
  tree: string,
  beside: CheckpointId | undefined,
  isSpelledOtherwise: (path: string) => boolean,
): Promise<Readonly<{ tree: string; ignoredSince: readonly RelativePath[] }>> {
  if (beside === undefined) return { tree, ignoredSince: [] }
  await expectKept(repository, [beside])
  const args = ['diff-tree', '-r', '-z', '--name-only', '--no-renames', '--diff-filter=D']
  const { stdout } = await repository.git([...args, beside, tree])
  const gone = lines(stdout).filter(path => !isSpelledOtherwise(path)) as RelativePath[]
  const root = await realpath(directory)
  const there = await Promise.all(gone.map(path => isOwnFile(root, path)))
  const ignoredSince = gone.filter((_, at) => there[at])
  if (ignoredSince.length === 0) return { tree, ignoredSince }
  const files = await entriesAt(repository, beside, ignoredSince)
  return { tree: await withFiles(repository, tree, files), ignoredSince }
}

export type LeavingOut = Readonly<{ person: PersonalPlaces | null; names: readonly string[] }>

async function recordWith(
  repository: PrivateRepository,
  leaving: LeavingOut,
  index: string,
  { directory, as, line, beside, leavesRepositoriesOut, leftOutLike = directory }: RecordAsked,
  signal: AbortSignal | undefined,
): Promise<Recorded> {
  const isFirst = !(await isThere(index))
  const theirs = as === 'working-copy' ? await trackedIn(repository, directory) : null
  const folds = await foldsCase(directory)
  const own = await leftOutOf(repository, directory, folds)
  const like = leftOutLike === directory ? null : await leftOutOf(repository, leftOutLike, folds)
  const left = [own, like].filter(each => each !== null)
  const isLeftOut = (path: string) => left.some(each => each.has(path))
  const settings = [...naming(folds), ...(isFirst ? INTO_ONE_PACK : [])]
  const patterns = leaving.names.map(name => `:(top,exclude,glob)**/${name}`)
  const add = async (given: readonly string[]) => {
    const all = [...settings, ...given]
    const here = { settings: all, worksOn: directory }
    const files = await Promise.all(left.map(each => patternsOf(repository, each, here)))
    const leftOut = [...patterns, ...files.flat()]
    const unborn = await addAll(repository, directory, index, all, leftOut, signal)
    if (folds && !isFirst) await spellAsOnDisk(repository, directory, index, all)
    await dropIgnored(repository, directory, index, theirs ?? [], all)
    return unborn
  }
  const ignores =
    theirs === null
      ? (own?.ignores ?? null)
      : await ignoresOf(repository, directory, leaving.person)
  if (theirs !== null && own !== null && ignores !== null)
    await keepIgnores(repository, directory, own, ignores)
  const unborn = await (ignores === null
    ? add([])
    : repository.scratch(async file => {
        await writeFile(file, ignores)
        return add(['-c', `core.excludesFile=${file}`])
      }))
  const list = async () =>
    indexEntries((await repository.git(['ls-files', '-s', '-z'], { index })).stdout)
  const found = await list()
  const others = found.filter(isOtherRepository).map(({ path }) => path)
  const nested = [...others, ...unborn].toSorted()
  if (theirs === null && nested.length > 0 && leavesRepositoriesOut !== true)
    throw unsupported(because('other-repositories', nested.join(', ')))
  const spellings = new Set(folds ? found.map(({ path }) => foldedPath(path)) : [])
  const notToBe = found.map(({ path }) => path).filter(isLeftOut)
  await dropFrom(repository, directory, index, [...others, ...notToBe])
  if (theirs !== null) {
    const known = new Set(found.map(({ path }) => path))
    const untold = theirs
      .filter(entry => !known.has(entry.path) && !isOtherRepository(entry) && !isLocal(entry.path))
      .map(({ path }) => path)
      .filter(path => !isLeftOut(path) && !spellings.has(foldedPath(path)))
    await takeFiles(repository, directory, index, untold, settings)
  }
  const { tree, ignoredSince } = await withIgnoredSince(
    repository,
    directory,
    await treeOf(repository, index),
    beside,
    path => spellings.has(foldedPath(path)),
  )
  const submodules = theirs?.filter(isOtherRepository) ?? []
  const theirOthers = submodules.map(({ path }) => path)
  const isTheirs = new Set<string>(theirOthers)
  const changed = await changedAmong(repository, directory, submodules)
  return {
    kind: 'recorded',
    checkpoint: await checkpointOf(repository, tree, line),
    repositoriesLeftOut: [...new Set([...nested, ...theirOthers])].toSorted() as RelativePath[],
    repositoriesWithWork: [
      ...nested.filter(path => !isTheirs.has(path)),
      ...changed,
    ] as RelativePath[],
    ignoredSince,
  }
}

export type RecordAsked = Parameters<Checkpoints['record']>[0]

/** Each works on an index of its own and puts it back whole, so that neither another process nor a stop leaves one locked. */
export async function record(
  repository: PrivateRepository,
  leaving: LeavingOut,
  asked: RecordAsked,
  signal?: AbortSignal,
): Promise<Recorded> {
  if (!(await isThere(asked.directory))) throw new Error(`no directory: ${asked.directory}`)
  const known = indexOf(repository, asked.directory)
  const attempt = (from: string | null) =>
    repository.scratch(async index => {
      if (from !== null) await copyOfIndex(from, index)
      const recorded = await recordWith(repository, leaving, index, asked, signal)
      await mkdir(indexesOf(repository), { recursive: true })
      await rename(index, known)
      return recorded
    })
  if (!(await isThere(known))) return attempt(null)
  // What is kept of the last time only saves time. It may be broken, or name what is not kept any more.
  return attempt(known).catch(error => {
    if (signal?.aborted === true) throw error
    return attempt(null)
  })
}
