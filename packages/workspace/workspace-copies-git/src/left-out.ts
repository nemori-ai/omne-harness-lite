import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { foldedPath } from '@omne-harness/workspace-contract'
import type { CheckpointId, DirectoryKind, RelativePath } from '@omne-harness/workspace-contract'
import { entriesAt } from './index-entries.ts'
import { ignoresOf, type PersonalPlaces } from './personal-ignores.ts'
import { lines, missing, nameOf, type PrivateRepository } from './private-repository.ts'

type Kept = Readonly<{ paths: readonly string[]; ignores: string | null }>
export type LeftOut = Kept & Readonly<{ has(path: string): boolean; magic: string }>

const FEW = 64

const noteOf = ({ place }: PrivateRepository, directory: string): string =>
  join(place, 'left-out', nameOf(directory))

async function keep(repository: PrivateRepository, directory: string, kept: Kept): Promise<void> {
  const note = noteOf(repository, directory)
  await mkdir(dirname(note), { recursive: true })
  await repository.scratch(async file => {
    await writeFile(file, JSON.stringify(kept), { flush: true })
    await rename(file, note)
  })
}

/** A name that is ignored git takes for one that was to be added, unless it is a pattern. */
const patternOf = (path: string) => {
  const literal = path.replaceAll(/[*?[\]\\]/gu, '\\$&')
  return literal.startsWith('\\') ? literal : `\\${literal}`
}

export async function leftOutOf(
  repository: PrivateRepository,
  directory: string,
  foldsCase: boolean,
): Promise<LeftOut | null> {
  const text = await readFile(noteOf(repository, directory), 'utf8').catch(missing)
  if (text === null) return null
  const kept = JSON.parse(text) as Kept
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

export const forgetLeftOut = (repository: PrivateRepository, directory: string): Promise<void> =>
  rm(noteOf(repository, directory), { force: true })

export async function moveLeftOut(
  repository: PrivateRepository,
  from: string,
  to: string,
): Promise<void> {
  const moved = await rename(noteOf(repository, from), noteOf(repository, to)).catch(missing)
  if (moved === null) await forgetLeftOut(repository, to)
}
