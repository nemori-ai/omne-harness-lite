import { lstat, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { because, foldedPath } from '@omne-harness/workspace-contract'
import type { CheckpointId, DirectoryKind, RelativePath } from '@omne-harness/workspace-contract'
import { entriesAt } from './index-entries.ts'
import { ignoresOf, type PersonalPlaces } from './personal-ignores.ts'
import { readRegistration } from './registering.ts'
import { isCopy, keptOf, moveFile } from './rooms.ts'
import {
  isThere as isFileThere,
  lines,
  missing,
  nameOf,
  unsupported,
  type PrivateRepository,
} from './private-repository.ts'

type Kept = Readonly<{ paths: readonly string[]; ignores: string | null }>
export type LeftOut = Kept & Readonly<{ has(path: string): boolean; magic: string }>

const FEW = 64

const noteOf = (repository: PrivateRepository, directory: string): string =>
  keptOf(repository, directory, 'left-out')

async function keep(repository: PrivateRepository, directory: string, kept: Kept): Promise<void> {
  const note = noteOf(repository, directory)
  await mkdir(join(repository.place, 'left-out'), { recursive: true })
  await repository.scratch(async file => {
    await writeFile(file, JSON.stringify(kept), { flush: true })
    await moveFile(file, note)
  })
}

/** A name that is ignored git takes for one that was to be added, unless it is a pattern. */
const patternOf = (path: string) => {
  const literal = path.replaceAll(/[*?[\]\\]/gu, '\\$&')
  return literal.startsWith('\\') ? literal : `\\${literal}`
}

/** A copy laid out before its room held what is kept of it: the list comes last, so that after a stop it begins again. */
export async function takeOver(repository: PrivateRepository, directory: string): Promise<void> {
  const { place } = repository
  const before = join(place, 'left-out', nameOf(directory))
  if (!isCopy(repository, directory) || !(await isFileThere(before))) return
  if (await isFileThere(noteOf(repository, directory))) return
  const registered = join(place, 'registrations', nameOf(directory))
  const registration = await readRegistration(registered)
  if (registration !== null) {
    const note = keptOf(repository, directory, 'registration')
    await writeFile(note, JSON.stringify(registration), { flush: true })
    await rm(registered)
  }
  await moveFile(before, noteOf(repository, directory))
}

function readKept(text: string): Kept | null {
  try {
    const { paths, ignores } = JSON.parse(text) as Partial<Kept>
    const isList = Array.isArray(paths) && paths.every(path => typeof path === 'string')
    return isList && (ignores === null || typeof ignores === 'string') ? { paths, ignores } : null
  } catch {
    return null
  }
}

/** A copy has files that must not come into a checkpoint, and only this tells which: without it nothing of the copy is taken. */
async function keptThere(repository: PrivateRepository, directory: string): Promise<Kept | null> {
  await takeOver(repository, directory)
  const text = await readFile(noteOf(repository, directory), 'utf8').catch(missing)
  if (text === null && !isCopy(repository, directory)) return null
  const kept = text === null ? null : readKept(text)
  if (kept === null) throw unsupported(because('left-out-not-known'))
  return kept
}

export async function leftOutOf(
  repository: PrivateRepository,
  directory: string,
  foldsCase: boolean,
): Promise<LeftOut | null> {
  const kept = await keptThere(repository, directory)
  if (kept === null) return null
  const here = (path: string) => (foldsCase ? foldedPath(path) : path)
  const paths = new Set(kept.paths.map(here))
  const magic = `:(top,exclude,glob${foldsCase ? ',icase' : ''})`
  return { ...kept, magic, has: path => paths.has(here(path)) }
}

/** What git has to be told to pass by: a few are all named, and of many only those it does not ignore anyway. */
export async function patternsOf(
  repository: PrivateRepository,
  { paths, magic }: LeftOut,
  asked: Parameters<PrivateRepository['ask']>[1],
): Promise<readonly string[]> {
  const named = (those: readonly string[]) => those.map(path => `${magic}${patternOf(path)}`)
  if (paths.length <= FEW) return named(paths)
  const input = Buffer.from(paths.map(path => `${path}\0`).join(''))
  const run = await repository.ask(['check-ignore', '--no-index', '-z', '--stdin'], {
    ...asked,
    input,
  })
  const ignored = new Set(run.code === 0 ? lines(run.stdout) : [])
  return named(paths.filter(path => !ignored.has(path)))
}

export async function leaveOut(
  repository: PrivateRepository,
  person: PersonalPlaces | null,
  asked: Readonly<{
    directory: string
    as: DirectoryKind
    paths: readonly RelativePath[]
    unlessIn?: CheckpointId
  }>,
): Promise<Readonly<{ kind: 'left-out' }>> {
  const { directory, as, unlessIn } = asked
  const known = unlessIn === undefined ? [] : await entriesAt(repository, unlessIn, asked.paths)
  for (const { path } of known) await rm(join(directory, path), { force: true })
  const isKnown = new Set<string>(known.map(({ path }) => path))
  const paths = asked.paths.filter(path => !isKnown.has(path))
  const ignores = as === 'plain' ? null : await ignoresOf(repository, directory, person)
  await keep(repository, directory, { paths, ignores })
  return { kind: 'left-out' }
}

/** Of a directory that is gone with all that was in it, only the directory. */
export async function leftOutGone(
  repository: PrivateRepository,
  directory: string,
): Promise<Readonly<{ kind: 'told'; paths: readonly RelativePath[] }>> {
  const kept = await leftOutOf(repository, directory, false)
  const isThere = new Map<string, Promise<boolean>>()
  const there = (path: string) => {
    const known = isThere.get(path) ?? lstat(join(directory, path)).then(Boolean, () => false)
    isThere.set(path, known)
    return known
  }
  const gone = new Set<string>()
  for (const path of kept?.paths ?? []) {
    if (await there(path)) continue
    let highest = path
    while (dirname(highest) !== '.' && !(await there(dirname(highest)))) highest = dirname(highest)
    gone.add(highest)
  }
  return { kind: 'told', paths: [...gone] as RelativePath[] }
}

/** What is ignored here when its repository cannot be asked any more. */
export async function keepIgnores(
  repository: PrivateRepository,
  directory: string,
  { paths, ignores: known }: LeftOut,
  ignores: string,
): Promise<void> {
  if (known !== ignores) await keep(repository, directory, { paths, ignores })
}
