import { realpath } from 'node:fs/promises'
import { join } from 'node:path'
import {
  segmentsBelow,
  type FacilityResult,
  type FileContentConflict,
  type FileKeptRef,
  type FileSetAside,
  type FileSetAsideFull,
  type FileUnsettled,
} from '@omne-harness/execution-environment-contract'
import { hostPathStyle } from '@omne-harness/execution-environment-host-local'
import {
  pathSegments,
  ROOT_PATH,
  STILL_CHANGING,
  type ContentsAnswer,
  type ContentsAt,
  type ContentsWrite,
  type ContentsWritten,
  type ContentVersion,
  type FileRange,
  type NoRoom,
  type OverwrittenHere,
  type OverwrittenPart,
  type RelativePath,
  type Seen,
} from '@omne-harness/workspace-contract'
import { versionOf } from './content-version.ts'
import { ABSENT, meet, refused, unavailable, unreadOf, type Met } from './contents-place.ts'
import {
  ATTEMPTS,
  CHANGING,
  FROM_HERE,
  HOST_AWAY,
  failureOf,
  fileRefusal,
  reach,
  readFile,
  refusalWhenStillShared,
  type Failed,
  type HostWays,
  type Root,
} from './contents-reach.ts'

type Tried = ContentsWritten | typeof CHANGING
type Asked<K extends ContentsWrite['kind']> = Extract<ContentsWrite, { kind: K }>

const conflict = (path: RelativePath, present: ContentVersion | null, kept?: FileKeptRef) =>
  ({ kind: 'conflict', path, present, overwritten: kept?.id ?? null }) as const
const CANNOT_CHECK = { kind: 'refused', reason: 'cannot-check-content' } as const
const putAsideOf = ({ kept, leftover }: FileSetAside | FileUnsettled) => ({
  overwritten: kept?.id ?? null,
  leftover: leftover?.id ?? null,
})
const written = (version: ContentVersion | null, aside: FileSetAside = {}) =>
  ({ kind: 'written', version, ...putAsideOf(aside) }) as const

function roomOf(result: Failed | FileSetAsideFull): NoRoom {
  if (!('full' in result)) return { what: 'disk' }
  return result.full === 'setAside'
    ? { what: 'overwritten', freesAtMs: result.freesAtMs }
    : { what: 'too-large-to-keep', mostBytes: result.mostBytes }
}

/** Nothing was changed: what can have passed by now is looked at again. */
function undone(result: Failed | FileSetAsideFull | FileUnsettled): Tried {
  if (result.kind === 'unknown') return { kind: 'unknown', ...putAsideOf(result) }
  if (result.kind !== 'rejected') return failureOf(result)
  switch (result.reason) {
    case 'capacity':
      return { kind: 'full', room: roomOf(result) }
    case 'invalidInput':
      return refused('bad-path')
    default:
      return failureOf(result)
  }
}

/** The version of a file and the stamp it was read at; none for what is no file, or one not to be read. */
async function versionAt(ways: HostWays, at: ContentsAt, met: Met) {
  const refusal = fileRefusal(met) ?? (await refusalWhenStillShared(ways, at, met))
  if (refusal !== null) return refusal
  const read = await readFile(ways, at, met, { from: 0, bytes: 1 })
  return read.kind === 'read' ? { kind: 'version' as const, version: read.value.version } : read
}

async function occupied(ways: HostWays, at: ContentsAt, met: Met): Promise<Tried> {
  const there = await versionAt(ways, at, met)
  if (there.kind === 'changing') return CHANGING
  return conflict(at.path, there.kind === 'version' ? there.version : null)
}

type Free = Readonly<{ kind: 'free'; path: string; parent: string }>

const isItselfRespelled = (there: Met, moving: Met | undefined): boolean =>
  moving !== undefined && there.stat.dev === moving.stat.dev && there.stat.ino === moving.stat.ino

async function freeAt(ways: HostWays, at: ContentsAt, moving?: Met): Promise<Free | Tried> {
  const met = await meet(at)
  if (met.kind === 'met' && !isItselfRespelled(met, moving)) return occupied(ways, at, met)
  if (met.kind !== 'met' && met.kind !== 'absent') return met
  const above = pathSegments(at.path).slice(0, -1).join('/')
  const parent = await meet({ ...at, path: (above || ROOT_PATH) as RelativePath })
  if (parent.kind !== 'met') return parent
  if (!parent.stat.isDirectory())
    return refused(parent.stat.isSymbolicLink() ? 'through-link' : 'not-a-directory')
  const name = pathSegments(at.path).at(-1) ?? ''
  return { kind: 'free', path: join(parent.path, name), parent: parent.path }
}

type Program = Asked<'put'>['program']

async function putNew(
  ways: HostWays,
  at: ContentsAt,
  bytes: Uint8Array,
  program: Program,
): Promise<Tried> {
  const free = await freeAt(ways, at)
  if (free.kind !== 'free') return free
  const { files, request } = await reach(ways, at, free.path, free.parent)
  const answer = await files.write({
    ...request,
    mode: 'create',
    bytes,
    expected: 'absent',
    ...(program && { executable: program.becomes }),
  })
  return checkedAnswer(at, answer, versionOf(bytes))
}

/** The file whose content a change is on the condition of. */
async function fileThere(ways: HostWays, at: ContentsAt): Promise<Met | Tried> {
  const met = await meet(at)
  if (met.kind === 'absent') return conflict(at.path, null)
  if (met.kind !== 'met') return met
  return fileRefusal(met) ?? (await refusalWhenStillShared(ways, at, met)) ?? met
}

async function putOver(
  ways: HostWays,
  at: ContentsAt,
  {
    bytes,
    digest,
    program,
  }: Readonly<{
    bytes: Uint8Array
    digest: ContentVersion
    program: Program
  }>,
): Promise<Tried> {
  const there = await fileThere(ways, at)
  if (there.kind !== 'met') return there
  const { files, request } = await reach(ways, at, there.path)
  const answer = await files.write({
    ...request,
    mode: 'replace',
    bytes,
    expected: { digest, ...(program && { executable: program.was }) },
    ...(program && { executable: program.becomes }),
  })
  return checkedAnswer(at, answer, versionOf(bytes))
}

function checkedAnswer(
  at: ContentsAt,
  answer: FacilityResult<FileSetAside> | FileContentConflict | FileSetAsideFull | FileUnsettled,
  version: ContentVersion | null,
): Tried {
  if (answer.kind === 'done') return written(version, answer.value)
  if ('present' in answer) return conflict(at.path, answer.present?.digest ?? null, answer.kept)
  return answer.kind === 'rejected' && answer.reason === 'unsupported'
    ? CANNOT_CHECK
    : undone(answer)
}

async function makeDirectory(ways: HostWays, at: ContentsAt): Promise<Tried> {
  const free = await freeAt(ways, at)
  if (free.kind !== 'free') return free
  const { files, request } = await reach(ways, at, free.path, free.parent)
  const made = await files.mkdir({ ...request, parents: false })
  return made.kind === 'done' ? written(null) : undone(made)
}

type AsSeen = Readonly<{
  kind: 'as-seen'
  met: Met
  /** The version the facility knows it by, taken before the content was looked at. */
  version: string
}>

async function asSeen(ways: HostWays, at: ContentsAt, seen: Seen): Promise<AsSeen | Tried> {
  const met = await meet(at)
  if (met.kind === 'absent') return conflict(at.path, null)
  if (met.kind !== 'met') return met
  if (met.stat.isSymbolicLink()) return refused('is-link')
  if (seen.kind === 'directory' && met.stat.isDirectory()) {
    if (Number(met.stat.mtimeMs) !== seen.modifiedMs) return conflict(at.path, null)
  } else if (seen.kind === 'directory' || met.stat.isDirectory()) return occupied(ways, at, met)
  const { files, request } = await reach(ways, at, met.path)
  const looked = await files.stat(request)
  if (looked.kind !== 'done') return undone(looked)
  if (seen.kind === 'file') {
    const there = await versionAt(ways, at, met)
    if (there.kind !== 'version') return there
    if (there.version !== seen.version) return conflict(at.path, there.version)
  }
  return { kind: 'as-seen', met, version: looked.value.version }
}

const isWithin = (path: RelativePath, directory: RelativePath) =>
  path === directory || path.startsWith(`${directory}/`)

async function move(ways: HostWays, at: ContentsAt, { to, seen }: Asked<'move'>): Promise<Tried> {
  if (isWithin(to, at.path)) return refused('bad-request')
  const source = await asSeen(ways, at, seen)
  if (source.kind !== 'as-seen') return source
  const free = await freeAt(ways, { ...at, path: to }, source.met)
  if (free.kind !== 'free') return free
  const { files, request } = await reach(ways, at, source.met.path)
  const parent = await reach(ways, at, free.parent)
  const moved = await files.move({
    ...request,
    target: { path: free.path, named: parent.request.named },
    replace: false,
    expectedVersion: source.version,
  })
  return moved.kind === 'done' ? written(null) : undone(moved)
}

async function remove(ways: HostWays, at: ContentsAt, { seen }: Asked<'remove'>): Promise<Tried> {
  if (seen.kind === 'file') {
    const there = await fileThere(ways, at)
    if (there.kind !== 'met') return there
    const { files, request } = await reach(ways, at, there.path)
    const expected = { digest: seen.version }
    return checkedAnswer(at, await files.remove({ ...request, recursive: false, expected }), null)
  }
  const there = await asSeen(ways, at, seen)
  if (there.kind !== 'as-seen') return there
  const { files, request } = await reach(ways, at, there.met.path)
  const removed = await files.remove({
    ...request,
    recursive: true,
    expectedVersion: there.version,
  })
  return removed.kind === 'done' ? written(null, removed.value) : undone(removed)
}

function attempt(ways: HostWays, at: ContentsAt, asked: ContentsWrite): Promise<Tried> {
  switch (asked.kind) {
    case 'put':
      return asked.over === 'absent'
        ? putNew(ways, at, asked.bytes, asked.program)
        : putOver(ways, at, { bytes: asked.bytes, digest: asked.over, program: asked.program })
    case 'make-directory':
      return makeDirectory(ways, at)
    case 'move':
      return move(ways, at, asked)
    case 'remove':
      return remove(ways, at, asked)
  }
}

/** Tried again only where nothing was changed. */
export async function writeContents(
  ways: HostWays,
  at: ContentsAt,
  asked: ContentsWrite,
): Promise<ContentsWritten> {
  if (ways.isHostAway()) return HOST_AWAY
  for (let tries = 0; tries < ATTEMPTS; tries++) {
    const answer = await attempt(ways, at, asked)
    if (answer.kind !== 'changing') return answer
  }
  return unavailable(STILL_CHANGING)
}

const belowOf = (root: string, path: string): RelativePath | null =>
  (segmentsBelow(root, path, hostPathStyle())?.join('/') as RelativePath | undefined) ?? null

export async function setAsideSince(
  ways: HostWays,
  at: Root,
  ms: number,
): Promise<ContentsAnswer<readonly OverwrittenHere[]>> {
  if (ways.isHostAway()) return HOST_AWAY
  const place = await meet({ ...at, path: ROOT_PATH })
  if (place.kind !== 'met') return place
  const listed = await ways.files(at).listKept({ ...FROM_HERE, path: at.root, sinceMs: ms })
  if (listed.kind !== 'done') return unavailable(listed.kind)
  const root = await realpath(at.root).catch(unreadOf)
  if (typeof root !== 'string') return root
  const value = listed.value.kept.flatMap(({ id, path, digest: version, keptAtMs: atMs }) => {
    const below = belowOf(root, path)
    return below === null ? [] : [{ id, path: below, version, atMs }]
  })
  return { kind: 'read', value }
}

export async function readSetAside(
  ways: HostWays,
  at: Root,
  id: string,
  { from, bytes }: FileRange,
): Promise<ContentsAnswer<OverwrittenPart>> {
  if (ways.isHostAway()) return HOST_AWAY
  const place = await meet({ ...at, path: ROOT_PATH })
  if (place.kind !== 'met') return place
  const read = await ways
    .files(at)
    .readKept({ ...FROM_HERE, kept: { id }, offsetBytes: from, limitBytes: bytes })
  if (read.kind !== 'done') {
    // Whose it is, is not told: one of another instance is as if it were not there.
    const isHidden =
      read.kind === 'rejected' && (read.reason === 'notFound' || read.reason === 'notAuthorized')
    return isHidden ? ABSENT : unavailable(read.kind)
  }
  const { path, keptAtMs, digest, sizeBytes, bytes: part } = read.value
  const root = await realpath(at.root).catch(unreadOf)
  if (typeof root !== 'string') return root
  const below = belowOf(root, path)
  if (below === null) return ABSENT
  const value = {
    version: digest,
    bytes: sizeBytes,
    from,
    part: Uint8Array.from(part),
    path: below,
    atMs: keptAtMs,
  }
  return { kind: 'read', value }
}
