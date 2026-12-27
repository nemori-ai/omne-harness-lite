import { because } from '@omne-harness/workspace-contract'
import {
  mkdir,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  rmdir,
  stat,
  writeFile,
} from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import type {
  CheckpointId,
  CopyLaid,
  CopyTakenDown,
  RelativePath,
} from '@omne-harness/workspace-contract'
import { entriesAt, indexEntries, isOtherRepository, treeEntries } from './index-entries.ts'
import {
  missing,
  expectKept,
  isThere,
  lines,
  nameOf,
  unsupported,
  type PrivateRepository,
} from './private-repository.ts'
import { forgetLeftOut } from './left-out.ts'
import { indexOf, namingHere, foldsCase } from './recording.ts'
import { takingTurnsBy } from './taking-turns.ts'

/** Written before the directory is registered and taken away after it no longer is: an old one without its directory is of a copy given up while the repository was away. */
type Registration = Readonly<{ of: string; common: string; identity: string; directory: string }>

const LOCK = ['--lock', '--reason', 'an isolated copy of omne: it is taken away there']

/** Git reads every registration of a repository to write one, and fails on one that is half written. */
const registering = takingTurnsBy()

const notesOf = ({ place }: PrivateRepository): string => join(place, 'registrations')
const noteOf = (repository: PrivateRepository, directory: string): string =>
  join(notesOf(repository), nameOf(directory))
const GIVEN_UP_MS = 60 * 60_000

/** Only below the directory the copies are in: nothing else is ever made or removed here. */
async function expectOurs(copiesDirectory: string, directory: string): Promise<void> {
  await mkdir(copiesDirectory, { recursive: true, mode: 0o700 })
  const way = relative(copiesDirectory, directory)
  if (way === '' || way.split(sep).includes('..') || isAbsolute(way))
    throw unsupported(because('not-a-place', directory))
  const [root, parent] = await Promise.all([
    realpath(copiesDirectory),
    realpath(dirname(directory)).catch(missing),
  ])
  if (parent !== null && parent !== join(root, dirname(way)))
    throw unsupported(because('not-a-place', directory))
}

/** Two names of the checkpoint may be one name here: one of the files would be written over the other. */
async function expectDistinct(
  repository: PrivateRepository,
  checkpoint: CheckpointId,
  directory: string,
): Promise<void> {
  if (!(await foldsCase(dirname(directory)))) return
  const seen = new Map<string, string>()
  for (const { path } of await treeEntries(repository, checkpoint)) {
    const folded = path.normalize('NFC').toLowerCase()
    const other = seen.get(folded)
    if (other !== undefined) throw unsupported(because('same-name-on-disk', `${other}, ${path}`))
    seen.set(folded, path)
  }
}

async function repositoryOf(
  repository: PrivateRepository,
  directory: string,
): Promise<Pick<Registration, 'common' | 'identity'> | null> {
  if (!(await isThere(directory))) return null
  const args = ['rev-parse', '--path-format=absolute', '--git-common-dir']
  const run = await repository.theirs(directory, args).catch(() => null)
  if (run === null) return null
  const common = run.stdout.toString('utf8').replace(/\n$/u, '')
  const { dev, ino } = await stat(common, { bigint: true })
  return { common, identity: `${dev}:${ino}` }
}

/** What their sparse checkout leaves out looks deleted in the copy unless its index says so too. */
async function leaveOutWhatTheyDo(
  repository: PrivateRepository,
  of: string,
  directory: string,
): Promise<void> {
  const { stdout } = await repository.theirs(of, ['ls-files', '-t', '-z'])
  const left = lines(stdout).filter(line => line.startsWith('S '))
  if (left.length === 0) return
  const paths = left.map(line => `${line.slice(2)}\0`).join('')
  await repository.theirs(directory, ['update-index', '--skip-worktree', '-z', '--stdin'], {
    input: Buffer.from(paths),
  })
}

async function register(
  repository: PrivateRepository,
  directory: string,
  of: string,
): Promise<string> {
  const theirs = await repositoryOf(repository, of)
  if (theirs === null) throw new Error(`no working copy of git: ${of}`)
  const head = await repository
    .theirs(of, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])
    .catch(() => null)
  if (head === null) throw unsupported(because('no-commit-yet'))
  const commit = head.stdout.toString('utf8').trim()

  const note = noteOf(repository, directory)
  await mkdir(dirname(note), { recursive: true })
  const registration: Registration = { of, ...theirs, directory }
  await writeFile(note, JSON.stringify(registration), { flush: true })
  const add = ['worktree', 'add', '--quiet', '--detach', '--no-checkout', ...LOCK]
  await registering(theirs.identity, () => repository.theirs(of, [...add, directory, commit]))
  await repository.theirs(directory, ['read-tree', 'HEAD'])
  await leaveOutWhatTheyDo(repository, of, directory)
  const { stdout } = await repository.theirs(directory, ['ls-files', '-s', '-z'])
  for (const { path } of indexEntries(stdout).filter(isOtherRepository))
    await mkdir(join(directory, path), { recursive: true })
  return commit
}

export async function lay(
  repository: PrivateRepository,
  copiesDirectory: string,
  asked: Readonly<{ checkpoint: CheckpointId; directory: string; of: string | null }>,
): Promise<CopyLaid> {
  const { checkpoint, directory, of } = asked
  await expectOurs(copiesDirectory, directory)
  await expectKept(repository, [checkpoint])
  if (((await readdir(directory).catch(missing)) ?? []).length > 0) return { kind: 'occupied' }
  await mkdir(dirname(directory), { recursive: true, mode: 0o700 })
  await expectDistinct(repository, checkpoint, directory)
  try {
    const commit = of === null ? null : await register(repository, directory, of)
    await mkdir(directory, { recursive: true })
    const settings = await namingHere(dirname(directory))
    await repository.scratch(async index => {
      const here = { index, settings, worksOn: directory }
      await repository.git(['read-tree', checkpoint], here)
      await repository.git(['checkout-index', '--all', '--index', '--quiet'], here)
      const kept = indexOf(repository, directory)
      await mkdir(dirname(kept), { recursive: true })
      await rename(index, kept)
    })
    return { kind: 'laid', commit }
  } catch (error) {
    await takeDown(repository, copiesDirectory, directory).catch(() => undefined)
    throw error
  }
}

export async function layFiles(
  repository: PrivateRepository,
  copiesDirectory: string,
  asked: Readonly<{ checkpoint: CheckpointId; directory: string; paths: readonly RelativePath[] }>,
): Promise<Readonly<{ kind: 'laid' }>> {
  const { checkpoint, directory, paths } = asked
  await expectOurs(copiesDirectory, directory)
  await expectKept(repository, [checkpoint])
  const [settings, entries] = await Promise.all([
    namingHere(dirname(directory)),
    entriesAt(repository, checkpoint, paths),
  ])
  const there = new Set(entries.map(({ path }) => path))
  await Promise.all(
    paths.filter(path => !there.has(path)).map(path => rm(join(directory, path), { force: true })),
  )
  await repository.scratch(async index => {
    const here = { index, settings, worksOn: directory }
    await repository.git(['read-tree', checkpoint], here)
    const input = Buffer.from([...there].map(path => `${path}\0`).join(''))
    await repository.git(['checkout-index', '--force', '--quiet', '-z', '--stdin'], {
      ...here,
      input,
    })
  })
  return { kind: 'laid' }
}

async function givenUp(repository: PrivateRepository, identity: string) {
  const found: { note: string; directory: string }[] = []
  for (const name of (await readdir(notesOf(repository)).catch(missing)) ?? []) {
    const note = join(notesOf(repository), name)
    const [text, about] = await Promise.all([
      readFile(note, 'utf8').catch(missing),
      stat(note).catch(missing),
    ])
    if (text === null || about === null) continue
    const now = /* wall-clock: operation-timing -- How long ago the file was written. */ Date.now()
    if (now - about.mtimeMs < GIVEN_UP_MS) continue
    const { directory, identity: theirs } = JSON.parse(text) as Registration
    if (theirs === identity && !(await isThere(directory))) found.push({ note, directory })
  }
  return found
}

/** Without `git`, for half a copy as well. The lock goes with the registration. */
export async function takeDown(
  repository: PrivateRepository,
  copiesDirectory: string,
  directory: string,
): Promise<CopyTakenDown> {
  await expectOurs(copiesDirectory, directory)
  await rm(directory, { recursive: true, force: true, maxRetries: 3 })
  if (dirname(directory) !== copiesDirectory) await rmdir(dirname(directory)).catch(() => undefined)
  await rm(indexOf(repository, directory), { force: true })
  await forgetLeftOut(repository, directory)
  const note = noteOf(repository, directory)
  const text = await readFile(note, 'utf8').catch(missing)
  if (text === null) return { kind: 'taken-down', registration: 'none' }
  const { of, identity } = JSON.parse(text) as Registration
  const theirs = await repositoryOf(repository, of)
  if (theirs?.identity !== identity) return { kind: 'taken-down', registration: 'held' }
  const gone = [{ note, directory }, ...(await givenUp(repository, identity))]
  const root = await realpath(copiesDirectory)
  const places = new Set(
    gone.flatMap(each => [each.directory, join(root, relative(copiesDirectory, each.directory))]),
  )
  await registering(identity, async () => {
    const { stdout } = await repository.theirs(of, ['worktree', 'list', '--porcelain', '-z'])
    const listed = lines(stdout).flatMap(line =>
      line.startsWith('worktree ') ? [line.slice(9)] : [],
    )
    for (const each of listed.filter(place => places.has(place)))
      await repository.theirs(of, ['worktree', 'remove', '--force', '--force', each])
  })
  for (const each of gone) await rm(each.note, { force: true })
  return { kind: 'taken-down', registration: 'none' }
}
