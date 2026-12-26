import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { CheckpointId, DirectoryKind, RelativePath } from '@omne-harness/workspace-contract'
import { treeEntries } from './index-entries.ts'
import { ignoresOf, type PersonalPlaces } from './personal-ignores.ts'
import { expectKept, missing, nameOf, type PrivateRepository } from './private-repository.ts'

type Kept = Readonly<{ paths: readonly string[]; but: readonly string[]; ignores: string | null }>
export type LeftOut = Kept & Readonly<{ patterns: readonly string[]; has(path: string): boolean }>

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

const isAtOrBelow = (path: string, directory: string) =>
  path === directory || path.startsWith(`${directory}/`)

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
  const here = (path: string) => (foldsCase ? path.normalize('NFC').toLowerCase() : path)
  const [paths, but] = [kept.paths.map(here), new Set(kept.but.map(here))]
  const magic = `:(top,exclude,glob${foldsCase ? ',icase' : ''})`
  return {
    ...kept,
    patterns: kept.paths.map(patternOf).flatMap(path => [`${magic}${path}`, `${magic}${path}/**`]),
    has: path => !but.has(here(path)) && paths.some(each => isAtOrBelow(here(path), each)),
  }
}

export async function leaveOut(
  repository: PrivateRepository,
  person: PersonalPlaces | null,
  asked: Readonly<{
    directory: string
    as: DirectoryKind
    paths: readonly RelativePath[]
    besides: CheckpointId
  }>,
): Promise<Readonly<{ kind: 'left-out' }>> {
  const { directory, as, paths, besides } = asked
  await expectKept(repository, [besides])
  const known = (await treeEntries(repository, besides)).map(({ path }) => path)
  const but = known.filter(path => paths.some(each => isAtOrBelow(path, each)))
  const left = paths.filter(path => !but.includes(path))
  const ignores = as === 'plain' ? null : await ignoresOf(repository, directory, person)
  await keep(repository, directory, { paths: left, but, ignores })
  return { kind: 'left-out' }
}

/** What is ignored here when its repository cannot be asked any more. */
export async function keepIgnores(
  repository: PrivateRepository,
  directory: string,
  { paths, but, ignores: known }: LeftOut,
  ignores: string,
): Promise<void> {
  if (known !== ignores) await keep(repository, directory, { paths, but, ignores })
}

export const forgetLeftOut = (repository: PrivateRepository, directory: string): Promise<void> =>
  rm(noteOf(repository, directory), { force: true })
