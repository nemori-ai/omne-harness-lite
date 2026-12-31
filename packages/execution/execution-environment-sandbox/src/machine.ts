import { readdir, readFile, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import {
  excludedRoots,
  scopeRoots,
  type ExcludedRoot,
  type FileEffect,
  type FilesScope,
} from '@omne-harness/execution-environment-contract'
import { KEPT_IN_GIT } from './places.ts'
import { holds, type HiddenPlace } from './rules.ts'

const real = (path: string): Promise<string | undefined> => realpath(path).catch(() => undefined)

/** The real path of a place that need not be there: what is there of it, and the rest as written. */
export async function realPlace(path: string): Promise<string> {
  const found = await real(path)
  if (found !== undefined) return found
  const above = dirname(path)
  return above === path ? path : join(await realPlace(above), basename(path))
}

/** The scope with every path real. A root that is not there cannot be told from another later, so it is left out. */
export async function realScope(
  scope: FilesScope,
): Promise<Readonly<{ scope: FilesScope; gone: readonly string[] }>> {
  const gone: string[] = []
  const rootsOf = async (effect: FileEffect) => {
    const roots = scopeRoots(scope, effect)
    if (roots === undefined) return {}
    const found: string[] = []
    for (const root of roots) {
      const at = await real(root)
      if (at !== undefined) found.push(at)
      else if (effect === 'write') gone.push(root)
    }
    return { [effect]: found }
  }
  const outOf = (effect: FileEffect) =>
    Promise.all(
      excludedRoots(scope, effect).map(async (each): Promise<ExcludedRoot> => {
        const root = await realPlace(each.root)
        return each.below === 'all'
          ? { root, below: 'all' }
          : { root, below: 'deepest', but: await Promise.all((each.but ?? []).map(realPlace)) }
      }),
    )
  const [read, write, notRead, notWrite] = await Promise.all([
    rootsOf('read'),
    rootsOf('write'),
    outOf('read'),
    outOf('write'),
  ])
  return { scope: { ...read, ...write, except: { read: notRead, write: notWrite } }, gone }
}

const lineOf = async (path: string) =>
  (await readFile(path, 'utf8').catch(() => undefined))?.split('\n')[0]?.trim()

/** The git directories around a place: the one its tree has, and what of them git runs by itself. */
export type Repository = Readonly<{
  /** Of the main repository, when the tree is one of its worktrees and it says so too. */
  shared: readonly string[]
  kept: readonly string[]
}>
const NO_REPOSITORY: Repository = { shared: [], kept: [] }
const keptIn = (directory: string) => KEPT_IN_GIT.map(name => join(directory, name))

export async function repositoryAround(place: string): Promise<Repository> {
  const entry = join(place, '.git')
  const inside = await real(entry)
  if (inside === undefined)
    return dirname(place) === place ? NO_REPOSITORY : repositoryAround(dirname(place))
  const named = /^gitdir: (.+)$/u.exec((await lineOf(inside)) ?? '')?.[1]
  if (named === undefined) return { shared: [], kept: keptIn(inside) }
  const own = await real(isAbsolute(named) ? named : resolve(place, named))
  if (own === undefined) return NO_REPOSITORY
  const common = await lineOf(join(own, 'commondir'))
  if (common === undefined) return { shared: [], kept: keptIn(own) }
  const main = await real(resolve(own, common))
  // The tree says whose it is in a file it may write itself, so the main repository has to say the same.
  const back = await lineOf(join(own, 'gitdir'))
  const isMutual =
    main !== undefined &&
    dirname(own) === join(main, 'worktrees') &&
    back !== undefined &&
    (await real(resolve(own, back))) === inside
  return isMutual
    ? { shared: [main], kept: [...keptIn(main), ...keptIn(own)] }
    : { shared: [], kept: keptIn(own) }
}

/** What the home has at its top that starts with a dot: the settings of programs, and where one is a link, what it leads to. */
export async function settingsIn(home: string): Promise<readonly string[]> {
  const names = await readdir(home).catch(() => [])
  const places = names.filter(name => name.startsWith('.')).map(name => join(home, name))
  const led = await Promise.all(places.map(realPlace))
  return [...new Set([...places, ...led.filter(place => !holds(place, home))])]
}

export const realHidden = (places: readonly HiddenPlace[]): Promise<readonly HiddenPlace[]> =>
  Promise.all(
    places.map(async place => ({
      root: await realPlace(place.root),
      as: place.as,
      shown: await Promise.all((place.shown ?? []).map(realPlace)),
      mayHold: await Promise.all((place.mayHold ?? []).map(realPlace)),
    })),
  )
