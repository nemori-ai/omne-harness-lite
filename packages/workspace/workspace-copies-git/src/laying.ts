import { because, foldedPath } from '@omne-harness/workspace-contract'
import { randomUUID } from 'node:crypto'
import {
  lstat,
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
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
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
  isThere,
  lines,
  nameOf,
  unsupported,
  type PrivateRepository,
} from './private-repository.ts'
import { forgetLeftOut, moveLeftOut } from './left-out.ts'
import { indexOf, namingHere, foldsCase } from './recording.ts'
import { takingTurnsBy } from './taking-turns.ts'

/** Written before the directory is registered and taken away after it no longer is: an old one without its directory is of a copy given up while the repository was away. */
type Registration = Readonly<{ of: string; common: string; identity: string; directory: string }>

const OURS = 'an isolated copy of omne: it is taken away there'
const LOCK = ['--lock', '--reason', OURS]

/** Git reads every registration of a repository to write one, and fails on one that is half written. */
const registering = takingTurnsBy()

const notesOf = ({ place }: PrivateRepository): string => join(place, 'registrations')
const noteOf = (repository: PrivateRepository, directory: string): string =>
  join(notesOf(repository), nameOf(directory))
const GIVEN_UP_MS = 60 * 60_000
const OCCUPIED: ReadonlySet<string> = new Set(['ENOTEMPTY', 'EEXIST', 'EPERM', 'ENOTDIR'])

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
    const folded = foldedPath(path)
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

const GOING = '.going-'
const COMING = '.coming-'

const identityOf = async (directory: string): Promise<string | null> => {
  const found = await lstat(directory, { bigint: true }).catch(missing)
  return found === null ? null : `${found.dev}:${found.ino}`
}

export const besideOf = (directory: string, token: string): string =>
  join(dirname(directory), `${COMING}${token}`, basename(directory))

export async function standingAt(copiesDirectory: string, directory: string): Promise<SeenAt> {
  await expectOurs(copiesDirectory, directory)
  const names = (await readdir(dirname(directory)).catch(missing)) ?? []
  return {
    identity: await identityOf(directory),
    beside:
      dirname(directory) === copiesDirectory
        ? []
        : names.filter(name => name.startsWith(GOING) || name.startsWith(COMING)),
  }
}

/** What a repository keeps of one of its working copies, as that one names it. */
async function adminOf(directory: string): Promise<string | null> {
  const text = await readFile(join(directory, '.git'), 'utf8').catch(() => null)
  const [, admin] = /^gitdir: (.+?)\n?$/u.exec(text ?? '') ?? []
  return admin === undefined ? null : resolve(directory, admin)
}

/** Git finds a working copy by its place alone, and where two were at one place it finds neither. */
async function forget(admin: string, place: string): Promise<void> {
  const at = await readFile(join(admin, 'gitdir'), 'utf8').catch(() => null)
  if (at === null || resolve(admin, at.trim()) !== join(place, '.git')) return
  const why = await readFile(join(admin, 'locked'), 'utf8').catch(() => '')
  if (why.trim() !== OURS || basename(dirname(admin)) !== 'worktrees') return
  await rm(admin, { recursive: true, force: true, maxRetries: 3 })
}

async function inTurn(admin: string, work: () => Promise<void>): Promise<void> {
  const common = await stat(dirname(dirname(admin)), { bigint: true }).catch(missing)
  if (common !== null) await registering(`${common.dev}:${common.ino}`, work)
}

async function forgetAllAt(common: string, place: string): Promise<void> {
  const all = join(common, 'worktrees')
  for (const name of (await readdir(all).catch(missing)) ?? []) await forget(join(all, name), place)
}

async function unregister(
  repository: PrivateRepository,
  copiesDirectory: string,
  directory: string,
) {
  await rm(indexOf(repository, directory), { force: true })
  await forgetLeftOut(repository, directory)
  const note = noteOf(repository, directory)
  const text = await readFile(note, 'utf8').catch(missing)
  if (text === null) return 'none'
  const { of, identity } = JSON.parse(text) as Registration
  const theirs = await repositoryOf(repository, of)
  if (theirs?.identity !== identity) return 'held'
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
    for (const each of new Set(listed.filter(place => places.has(place))))
      if (listed.filter(place => place === each).length > 1) await forgetAllAt(theirs.common, each)
      else await repository.theirs(of, ['worktree', 'remove', '--force', '--force', each])
  })
  for (const each of gone) await rm(each.note, { force: true })
  return 'none'
}

/** Without `git`, for half a copy as well. The lock goes with the registration. */
export async function takeDown(
  repository: PrivateRepository,
  copiesDirectory: string,
  directory: string,
  seen?: SeenAt,
): Promise<CopyTakenDown> {
  const { identity, beside } = seen ?? (await standingAt(copiesDirectory, directory))
  await expectOurs(copiesDirectory, directory)
  const parent = dirname(directory)
  const going = `${GOING}${randomUUID()}`
  const isThere = await identityOf(directory)
  const admin = isThere !== null && isThere === identity ? await adminOf(directory) : null
  if (isThere !== null && isThere === identity) await rename(directory, join(parent, going))
  for (const name of new Set([...beside, going]))
    await rm(join(parent, name), { recursive: true, force: true, maxRetries: 3 })
  if (parent !== copiesDirectory) await rmdir(parent).catch(() => undefined)
  const left = beside
    .filter(name => name.startsWith(COMING))
    .map(name => join(parent, name, basename(directory)))
  for (const each of left) await unregister(repository, copiesDirectory, each)
  if ((await identityOf(directory)) !== null) {
    if (admin !== null) await inTurn(admin, () => forget(admin, directory))
    return { kind: 'taken-down', registration: 'none' }
  }
  return {
    kind: 'taken-down',
    registration: await unregister(repository, copiesDirectory, directory),
  }
}

export async function moveIn(
  repository: PrivateRepository,
  copiesDirectory: string,
  { beside, directory }: Readonly<{ beside: string; directory: string }>,
): Promise<Readonly<{ kind: 'moved' | 'occupied' }>> {
  await expectOurs(copiesDirectory, directory)
  await expectOurs(copiesDirectory, beside)
  if ((await identityOf(directory)) !== null) return { kind: 'occupied' }
  const isOccupied = await rename(beside, directory).then(
    () => false,
    error => {
      if (OCCUPIED.has((error as NodeJS.ErrnoException).code ?? '')) return true
      throw error
    },
  )
  if (isOccupied) return { kind: 'occupied' }
  await rename(indexOf(repository, beside), indexOf(repository, directory))
  await moveLeftOut(repository, beside, directory)
  const text = await readFile(noteOf(repository, beside), 'utf8').catch(missing)
  if (text !== null) {
    const registration = JSON.parse(text) as Registration
    await writeFile(noteOf(repository, directory), JSON.stringify({ ...registration, directory }), {
      flush: true,
    })
    await registering(registration.identity, () =>
      repository.theirs(registration.of, ['worktree', 'repair', directory]),
    )
    await rm(noteOf(repository, beside), { force: true })
  }
  await rmdir(dirname(beside)).catch(() => undefined)
  return { kind: 'moved' }
}
