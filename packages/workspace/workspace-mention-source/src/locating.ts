import type { MentionThing } from '@omne-harness/session-contract'
import type {
  MentionAt,
  MentionGiven,
  MentionRoot,
} from '@omne-harness/session-cordis-contract/cordis'
import { relativePath, STILL_CHANGING, type RelativePath } from '@omne-harness/workspace-contract'
import { basename, dirname, join } from 'node:path'
import { isOfGit, joined, namedBy, rootOf, toldElsewhere, topOf } from './identity.ts'
import type { MentionPorts } from './ports.ts'
import { fileAt } from './shelf.ts'
import { fileThing, named, workspaceThing } from './things.ts'

type Placed = Readonly<{ root: MentionRoot; path: RelativePath | null }>

/** The deepest root the path is in. */
function placedIn({ roots }: Pick<MentionGiven, 'roots'>, path: string): Placed | null {
  const [root] = roots
    .filter(({ directory }) => path === directory || path.startsWith(`${directory}/`))
    .toSorted((one, other) => other.directory.length - one.directory.length)
  if (root === undefined) return null
  if (path === root.directory) return { root, path: null }
  const rest = relativePath(path.slice(root.directory.length + 1))
  return rest === null ? null : { root, path: joined(topOf(root), rest) }
}

async function placeOf<P>(
  ports: MentionPorts<P>,
  given: MentionGiven<P>,
  at: MentionAt,
): Promise<Placed | null> {
  if ('path' in at) {
    const placed = placedIn(given, at.path)
    if (placed !== null) return placed
    const directory = await ports.canonical(dirname(at.path))
    if (directory === null) return null
    const whole = placedIn(given, join(directory, basename(at.path)))
    if (whole !== null) return whole
    const itself = await ports.canonical(at.path)
    const root = given.roots.find(({ directory: top }) => top === itself)
    return root === undefined ? null : { root, path: null }
  }
  const name = namedBy(at.identity)
  const root = name === null ? undefined : rootOf(given, name)
  if (name === null || root === undefined) return null
  if (name.path === null || name.path === root.within) return { root, path: null }
  const path = relativePath(name.path)
  return path === null ? null : { root, path }
}

/** Whether another workspace of the session has, or may have, a thing of this name. */
async function isElsewhere<P>(
  ports: MentionPorts<P>,
  given: MentionGiven<P>,
  root: MentionRoot,
  name: string,
): Promise<boolean> {
  const others = given.roots.filter(other => other !== root)
  const names = ports.names()
  const held = others.map(async other => {
    const place = fileAt(other, topOf(other))
    if (names === undefined || place === null) return true
    const asked = { opening: 'located', words: '', limit: 1 }
    const found = await names.find(given, place, asked, given.signal)
    if (found.kind !== 'read') return true
    return (
      found.value.holding(new Set([name]), toldElsewhere(other, given.roots))?.has(name) !== false
    )
  })
  return (await Promise.all(held)).includes(true)
}

/** The thing as it is now, with its version. It is null for all that cannot be pointed at, whatever the reason. */
export async function located<P>(
  ports: MentionPorts<P>,
  given: MentionGiven<P>,
  at: MentionAt,
): Promise<MentionThing | null> {
  const placed = await placeOf(ports, given, at)
  if (placed === null) return null
  const { root, path } = placed
  if (path === null) return workspaceThing(root, root.directory)
  if (isOfGit(path)) return null
  const files = ports.files()
  const place = fileAt(root, path)
  if (files === undefined) throw new Error('no files can be read now')
  if (place === null) return null
  const looked = await files.look(given, place)
  if (looked.kind === 'unavailable' || looked.kind === 'instance-unavailable')
    throw new Error('it cannot be told now')
  if (looked.kind !== 'read') return null
  const { kind, ignored } = looked.value
  let version = looked.value.version ?? null
  if (looked.value.kind === 'file' && version === null && looked.value.bytes <= COMPARED_BYTES) {
    const read = await files.read(given, place, { from: 0, bytes: 1 }, given.signal)
    if (read.kind === 'read') ({ version } = read.value)
    else if (read.kind !== 'unavailable') return null
    else if (read.diagnostic !== STILL_CHANGING) throw new Error('it cannot be read now')
  }
  const thing = fileThing(root, path, kind, { version, isIgnored: ignored })
  return named(thing, await isElsewhere(ports, given, root, thing.name))
}

/** Up to here a file is read to tell what version it is. */
export const COMPARED_BYTES = 64 * 1024 * 1024
