import type { MentionThing } from '@omne-harness/session-contract'
import type {
  MentionAt,
  MentionGiven,
  MentionRoot,
} from '@omne-harness/session-cordis-contract/cordis'
import { relativePath, type FilesAnswer, type RelativePath } from '@omne-harness/workspace-contract'
import { join } from 'node:path'
import { isOfGit, joined, namedBy, rootOf, toldElsewhere, topOf } from './identity.ts'
import type { MentionPorts } from './ports.ts'
import { reachOf, type Reach } from './reach.ts'
import { fileAt } from './shelf.ts'
import { versionNow } from './version-now.ts'
import { fileThing, named, workspaceThing } from './things.ts'

type Placed = Readonly<{ root: MentionRoot; path: RelativePath | null }>

const isIn = (path: string, top: string): boolean => path === top || path.startsWith(`${top}/`)

const OTHER_NAME = /^\/private(?=\/(?:tmp|var|etc)(?:\/|$))/u
/** macOS has two names for its temporary places, and gives now one of them, now the other. */
const oneName = (path: string): string =>
  process.platform === 'darwin' ? path.replace(OTHER_NAME, '') : path

/** The deepest root the path is in. */
function placedIn({ roots }: Pick<MentionGiven, 'roots'>, path: string): Placed | null {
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

/** By the names the workspaces are known under and by nothing else: the disk is not asked about a place outside them. */
async function placeAt<P>(
  ports: MentionPorts<P>,
  given: MentionGiven<P>,
  path: string,
): Promise<Placed | null> {
  const placed = placedIn(given, path)
  if (placed !== null) return placed
  const known = await Promise.all(
    given.roots.map(async root => ({ root, address: await ports.addressOf(given, root) })),
  )
  const [added] = known
    .flatMap(({ root, address }) =>
      address === null ? [] : [{ root, address: join(oneName(address), root.within ?? '') }],
    )
    .filter(({ address }) => isIn(path, address))
    .toSorted((one, other) => other.address.length - one.address.length)
  return added === undefined
    ? null
    : placedIn(given, `${oneName(added.root.directory)}${path.slice(added.address.length)}`)
}

async function placeOf<P>(
  ports: MentionPorts<P>,
  given: MentionGiven<P>,
  at: MentionAt,
): Promise<Placed | null> {
  if ('path' in at) return placeAt(ports, given, oneName(at.path))
  const name = namedBy(at.identity)
  const root = name === null ? undefined : rootOf(given, name)
  if (name === null || root === undefined) return null
  if (name.path === null || name.path === root.within) return { root, path: null }
  const path = relativePath(name.path)
  return path === null ? null : { root, path }
}

/** Whether another workspace of the session has, or may have, a thing of this name. */
async function isElsewhere<P>(
  names: Reach<P>['names'],
  given: MentionGiven<P>,
  root: MentionRoot,
  name: string,
): Promise<boolean> {
  const others = given.roots.filter(other => other !== root)
  const held = others.map(async other => {
    const place = fileAt(other, topOf(other))
    if (place === null) return true
    const except = toldElsewhere(other, given.roots)
    const known = await names.known(given, place, new Set([name]), except)
    return known.kind !== 'read' || known.value?.has(name) !== false
  })
  return (await Promise.all(held)).includes(true)
}

function none(answer: Exclude<FilesAnswer<unknown>, { kind: 'read' }>): null {
  if (answer.kind === 'unavailable' || answer.kind === 'instance-unavailable')
    throw new Error('it cannot be told now')
  return null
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
  const place = fileAt(root, path)
  const reach = await reachOf(ports, given)
  if (reach === null) throw new Error('no files can be read now')
  if (place === null) return null
  const looked = await reach.files.look(given, place)
  if (looked.kind !== 'read') return none(looked)
  const { kind, ignored } = looked.value
  const now =
    looked.value.kind === 'file'
      ? await versionNow(reach, given, { ...place, path }, looked.value)
      : null
  if (now !== null && now.kind !== 'read') return none(now)
  const version = now?.value.version ?? null
  const thing = fileThing(root, path, kind, { version, isIgnored: ignored })
  return named(thing, await isElsewhere(reach.names, given, root, thing.name))
}
