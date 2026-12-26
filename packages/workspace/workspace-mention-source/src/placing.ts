import type { MentionGiven, MentionRoot } from '@omne-harness/session-cordis-contract/cordis'
import { relativePath, type RelativePath } from '@omne-harness/workspace-contract'
import { below, identityOf, joined, namedBy, rootOf, topOf } from './identity.ts'

/** Where a thing is, by the deepest root it is in; without a path, that root itself. */
export type Placed = Readonly<{ root: MentionRoot; path: RelativePath | null }>
type Roots = Pick<MentionGiven, 'roots'>

export const isIn = (path: string, top: string): boolean =>
  path === top || path.startsWith(`${top}/`)

const OTHER_NAME = /^\/private(?=\/(?:tmp|var|etc)(?:\/|$))/u
/** macOS has two names for its temporary places, and gives now one of them, now the other. */
export const oneName = (path: string): string =>
  process.platform === 'darwin' ? path.replace(OTHER_NAME, '') : path

export function placedIn({ roots }: Roots, path: string): Placed | null {
  const [top] = roots
    .map(root => ({ root, directory: oneName(root.directory) }))
    .filter(({ directory }) => isIn(path, directory))
    .toSorted((one, other) => other.directory.length - one.directory.length)
  if (top === undefined) return null
  const { root, directory } = top
  if (path === directory) return { root, path: null }
  const rest = relativePath(path.slice(directory.length + 1))
  return rest === null ? null : { root, path: joined(topOf(root), rest) }
}

/** A path of a root, by the deepest root there is for it. */
export function deepest(given: Roots, root: MentionRoot, path: RelativePath): Placed | null {
  const top = oneName(root.directory)
  const rest = path === topOf(root) ? null : below(topOf(root), path)
  return placedIn(given, rest === null ? top : `${top}/${rest}`)
}

export function placeNamed(given: Roots, identity: string): Placed | null {
  const name = namedBy(identity)
  const root = name === null ? undefined : rootOf(given, name)
  if (name === null || root === undefined) return null
  const path = name.path === null ? topOf(root) : relativePath(name.path)
  return path === null ? null : deepest(given, root, path)
}

export const nameOfPlace = ({ root, path }: Placed): string => identityOf(root, path ?? root.within)
