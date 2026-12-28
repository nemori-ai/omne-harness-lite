import { because, foldedPath } from '@omne-harness/workspace-contract'
import { mkdir, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import type {
  CheckpointId,
  CopyLaid,
  CopyTakenDown,
  RelativePath,
  SeenAt,
} from '@omne-harness/workspace-contract'
import { entriesAt, indexEntries, isOtherRepository, treeEntries } from './index-entries.ts'
import {
  missing,
  expectKept,
  lines,
  unsupported,
  type PrivateRepository,
} from './private-repository.ts'
import { takeOver } from './left-out.ts'
import {
  LOCK,
  readRegistration,
  registering,
  repositoryOf,
  unregister,
  type Registration,
} from './registering.ts'
import { foldsCase, namingHere } from './recording.ts'
import { claimed, copyIn, identityOf, keptOf, moveFile, roomOf, roomsBeside } from './rooms.ts'

const OCCUPIED: ReadonlySet<string> = new Set(['ENOTEMPTY', 'EEXIST', 'EPERM', 'ENOTDIR'])

/** Only below the directory the copies are in: nothing else is ever made or removed here. */
async function expectOurs(copiesDirectory: string, directory: string): Promise<void> {
  await mkdir(copiesDirectory, { recursive: true, mode: 0o700 })
  const way = relative(copiesDirectory, directory)
  if (way.split(sep).length !== 2 || way.split(sep).includes('..') || isAbsolute(way))
    throw unsupported(because('not-a-place', directory))
  const [root, parent] = await Promise.all([
    realpath(copiesDirectory),
    realpath(dirname(directory)).catch(missing),
  ])
  if (parent !== null && parent !== join(root, dirname(way)))
    throw unsupported(because('not-a-place', directory))
}

async function expectDistinct(
  repository: PrivateRepository,
  checkpoint: CheckpointId,
  directory: string,
): Promise<void> {
  if (!(await foldsCase(dirname(directory)))) return
  const seen = new Map<string, string>()
  for (const { path } of await treeEntries(repository, checkpoint)) {
    const folded = foldedPath(path)
    const other = seen.get(folded)
    if (other !== undefined) throw unsupported(because('same-name-on-disk', `${other}, ${path}`))
    seen.set(folded, path)
  }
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

  const registration: Registration = { of, ...theirs, copy: copyIn(roomOf(directory)) }
  const note = keptOf(repository, directory, 'registration')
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
  asked: Readonly<{ checkpoint: CheckpointId; directory: string; of: string | null }>,
): Promise<CopyLaid> {
  const { checkpoint, directory, of } = asked
  await expectOurs(repository.copiesDirectory, directory)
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
      await moveFile(index, keptOf(repository, directory, 'index'))
    })
    return { kind: 'laid', commit }
  } catch (error) {
    await takeDown(repository, directory).catch(() => undefined)
    throw error
  }
}

export async function layFiles(
  repository: PrivateRepository,
  asked: Readonly<{ checkpoint: CheckpointId; directory: string; paths: readonly RelativePath[] }>,
): Promise<Readonly<{ kind: 'laid' }>> {
  const { checkpoint, directory, paths } = asked
  await expectOurs(repository.copiesDirectory, directory)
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

export async function standingAt(copiesDirectory: string, directory: string): Promise<SeenAt> {
  await expectOurs(copiesDirectory, directory)
  return { identity: await identityOf(directory), beside: await roomsBeside(directory) }
}

/** Without `git`, for half a copy as well. The lock goes with the registration. */
export async function takeDown(
  repository: PrivateRepository,
  directory: string,
  seen?: SeenAt,
): Promise<CopyTakenDown> {
  const { copiesDirectory } = repository
  await takeOver(repository, directory).catch(missing)
  const { identity, beside } = seen ?? (await standingAt(copiesDirectory, directory))
  await expectOurs(copiesDirectory, directory)
  const room = roomOf(directory)
  const rooms = beside.map(name => join(copiesDirectory, name))
  if ((await identityOf(directory)) === identity) rooms.push(room)
  const going: string[] = []
  for (const each of rooms) {
    const taken = await claimed(each)
    if (taken === null) continue
    const isOther =
      each === room && (await identityOf(join(taken, basename(directory)))) !== identity
    if (isOther) await rename(taken, room)
    else going.push(taken)
  }
  const notes = going.map(each =>
    keptOf(repository, join(each, basename(directory)), 'registration'),
  )
  const registration = await unregister(repository, copyIn(room), notes)
  for (const each of going) await rm(each, { recursive: true, force: true, maxRetries: 3 })
  return { kind: 'taken-down', registration }
}

export async function moveIn(
  repository: PrivateRepository,
  { beside, directory }: Readonly<{ beside: string; directory: string }>,
): Promise<Readonly<{ kind: 'moved' | 'occupied' }>> {
  const { copiesDirectory } = repository
  await expectOurs(copiesDirectory, directory)
  await expectOurs(copiesDirectory, beside)
  if ((await identityOf(roomOf(directory))) !== null) return { kind: 'occupied' }
  const isOccupied = await rename(roomOf(beside), roomOf(directory)).then(
    () => false,
    error => {
      if (OCCUPIED.has((error as NodeJS.ErrnoException).code ?? '')) return true
      throw error
    },
  )
  if (isOccupied) return { kind: 'occupied' }
  const registration = await readRegistration(keptOf(repository, directory, 'registration'))
  if (registration !== null)
    await registering(registration.identity, () =>
      repository.theirs(registration.of, ['worktree', 'repair', directory]),
    )
  return { kind: 'moved' }
}
