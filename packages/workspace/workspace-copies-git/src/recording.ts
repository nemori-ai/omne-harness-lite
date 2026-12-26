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
} from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { DirectoryKind, Recorded, RelativePath } from '@omne-harness/workspace-contract'
import { indexEntries, isOtherRepository, treeOf } from './index-entries.ts'
import { withIgnores, type PersonalPlaces } from './personal-ignores.ts'
import {
  checkpointOf,
  isThere,
  nameOf,
  unsupported,
  type PrivateRepository,
} from './private-repository.ts'

/** What belongs to this machine alone is never recorded, whether it is ignored or not. */
const LOCAL = '.omne.local'
/** Patterns and not the name: git takes a name that is ignored for one that was to be added, and fails. */
const NOT_LOCAL = ['.omne.loca[l]', '.omne.loca[l]/**'].map(each => `:(top,exclude,glob)${each}`)
const INTO_ONE_PACK = ['-c', 'core.bigFileThreshold=1']
const NO_COMMIT = /^error: '(.+?)\/?' does not have a commit checked out$/u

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

export const namingHere = async (directory: string): Promise<readonly string[]> => [
  '-c',
  `core.ignoreCase=${await foldsCase(directory)}`,
  '-c',
  `core.precomposeUnicode=${process.platform === 'darwin'}`,
  '-c',
  `core.fileMode=${process.platform !== 'win32'}`,
]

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

type OfTheirs = Readonly<{ excludes: string; tracked: ReturnType<typeof indexEntries> }>

async function ofTheirs(repository: PrivateRepository, directory: string): Promise<OfTheirs> {
  const [excludes, tracked] = await Promise.all([
    repository.theirs(directory, [
      'rev-parse',
      '--path-format=absolute',
      '--git-path',
      'info/exclude',
    ]),
    repository.theirs(directory, ['ls-files', '-s', '-z']),
  ])
  return {
    excludes: excludes.stdout.toString('utf8').replace(/\n$/u, ''),
    tracked: indexEntries(tracked.stdout),
  }
}

async function isOwnFile(root: string, path: string): Promise<boolean> {
  const parent = await realpath(join(root, dirname(path))).catch(() => null)
  if (parent !== join(root, dirname(path))) return false
  return lstat(join(root, path)).then(
    found => !found.isDirectory(),
    () => false,
  )
}

async function takeIgnoredTracked(
  repository: PrivateRepository,
  directory: string,
  index: string,
  tracked: OfTheirs['tracked'],
  found: OfTheirs['tracked'],
  settings: readonly string[],
): Promise<void> {
  const known = new Set(found.map(({ path }) => path))
  const missing = tracked.filter(
    entry => !known.has(entry.path) && !isOtherRepository(entry) && !isLocal(entry.path),
  )
  const root = await realpath(directory)
  const there = await Promise.all(missing.map(({ path }) => isOwnFile(root, path)))
  const paths = missing.filter((_, at) => there[at]).map(({ path }) => `${path}\0`)
  if (paths.length === 0) return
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
  names: readonly string[],
  signal: AbortSignal | undefined,
): Promise<readonly string[]> {
  const left = names.map(name => `:(top,exclude,glob)**/${name}`)
  const paths = ['.', ...NOT_LOCAL, ...left]
  const args = ['add', '--all', '--ignore-errors', '--', ...paths]
  const run = await repository.ask(args, {
    index,
    settings: ['-c', 'advice.addEmbeddedRepo=false', ...settings],
    worksOn: directory,
    variables: { GIT_LITERAL_PATHSPECS: '0' },
    ...(signal !== undefined && { signal }),
  })
  if (run.code === 0) return []
  const said = run.stderr.split('\n').filter(line => /^(?:error|fatal): /u.test(line))
  const unborn = said.flatMap(line => NO_COMMIT.exec(line)?.[1] ?? [])
  if (unborn.length === 0 || said.length > unborn.length + 1)
    throw new Error(run.stderr.trim() || `git add ended with ${run.code}`)
  return unborn
}

export type LeavingOut = Readonly<{ person: PersonalPlaces | null; names: readonly string[] }>

async function recordWith(
  repository: PrivateRepository,
  leaving: LeavingOut,
  index: string,
  { directory, as, line }: RecordAsked,
  signal: AbortSignal | undefined,
): Promise<Recorded> {
  const isFirst = !(await isThere(index))
  const theirs = as === 'working-copy' ? await ofTheirs(repository, directory) : null
  const settings = [...(await namingHere(directory)), ...(isFirst ? INTO_ONE_PACK : [])]
  const add = (given: readonly string[]) =>
    addAll(repository, directory, index, [...settings, ...given], leaving.names, signal)
  const unborn = await (theirs === null
    ? add([])
    : withIgnores(repository, { directory, excludes: theirs.excludes }, leaving.person, file =>
        add(['-c', `core.excludesFile=${file}`]),
      ))
  const list = async () =>
    indexEntries((await repository.git(['ls-files', '-s', '-z'], { index })).stdout)
  const found = await list()
  const others = found.filter(isOtherRepository).map(({ path }) => path)
  const nested = [...others, ...unborn].toSorted()
  if (theirs === null && nested.length > 0)
    throw unsupported(`other repositories are in the directory: ${nested.join(', ')}`)
  if (others.length > 0)
    await repository.git(['update-index', '--force-remove', '-z', '--stdin'], {
      index,
      worksOn: directory,
      input: Buffer.from(others.map(path => `${path}\0`).join('')),
    })
  if (theirs !== null)
    await takeIgnoredTracked(repository, directory, index, theirs.tracked, found, settings)
  const tree = await treeOf(repository, index)
  const theirOthers = theirs?.tracked.filter(isOtherRepository).map(({ path }) => path) ?? []
  return {
    kind: 'recorded',
    checkpoint: await checkpointOf(repository, tree, line),
    repositoriesLeftOut: [...new Set([...nested, ...theirOthers])].toSorted() as RelativePath[],
  }
}

export type RecordAsked = Readonly<{ directory: string; as: DirectoryKind; line: string }>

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
