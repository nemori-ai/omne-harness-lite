import { originRef, type FacilityResult } from '@omne-harness/execution-environment-contract'
import {
  createHostFiles,
  hostObjectToken,
  type HostSetAside,
} from '@omne-harness/execution-environment-host-local'
import type { Access } from '@omne-harness/legal-identity'
import { lineCount } from '@omne-harness/line-changes'
import {
  STILL_CHANGING,
  type ContentsAnswer,
  type ContentsAt,
  type ContentVersion,
  type FilePart,
  type FileRange,
} from '@omne-harness/workspace-contract'
import { stampOf, versionDigest, type KnownVersions } from './content-version.ts'
import { meet, refused, unavailable, unreadOf, type Met, type Unread } from './contents-place.ts'

const STOPPED = unavailable('stopped')
const SEGMENT_BYTES = 1024 * 1024
/** The version is a digest of the whole: above this it would take many seconds. */
const READ_MOST_BYTES = 2 * 1024 * 1024 * 1024
export const ATTEMPTS = 3

export const CHANGING = Object.freeze({ kind: 'changing' as const })
export type Attempt<T> = ContentsAnswer<T> | typeof CHANGING
export type Failed = Exclude<FacilityResult<never>, { kind: 'done' }>

export function failureOf(result: Failed): Unread | typeof CHANGING {
  if (result.kind !== 'rejected') return unavailable(result.kind)
  switch (result.reason) {
    case 'notFound':
    case 'notDirectory':
    case 'conflict':
    case 'unsupported':
      return CHANGING
    case 'notAuthorized':
      return refused('no-access')
    default:
      return unavailable(result.reason)
  }
}

export async function steady<T>(
  at: ContentsAt,
  run: (met: Met) => Promise<Attempt<T>>,
): Promise<ContentsAnswer<T>> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const met = await meet(at)
    if (met.kind !== 'met') return met
    const answer = await run(met).catch(unreadOf)
    // It was there a moment ago: looked at again, it is gone for good or was only replaced.
    if (answer.kind !== 'changing' && answer.kind !== 'absent') return answer
  }
  return unavailable(STILL_CHANGING)
}

/** The attachment was verified by the domain: the facility has no guard here that would ask who. */
const VERIFIED_BEFORE = Object.freeze({
  principal: null,
  tenant: null,
}) as unknown as Access<unknown>

export const FROM_HERE = Object.freeze({
  access: VERIFIED_BEFORE,
  binding: { kind: 'host_machine' as const },
  origin: originRef('workspace-contents'),
  requestId: 'workspace-contents',
})

export type Root = Omit<ContentsAt, 'path'>

/** `files` gives a facility for one operation, fenced into the root by its identity, that leaves nothing to give back. */
export type HostWays = Readonly<{
  files(root: Root, without?: readonly string[]): ReturnType<typeof createHostFiles>
  /** Whose place for what is written over it is, is not there now: whether a file can be changed cannot be told. */
  isHostAway(): boolean
  known: KnownVersions
}>

export const HOST_AWAY = unavailable('execution-host')

export type SetAsideHere = Readonly<{
  /** Asked for at every change: it belongs to the host row, which may be loaded anew. */
  setAside?: () => Omit<HostSetAside, 'tenant' | 'diagnose'> | undefined
  diagnose?: HostSetAside['diagnose']
}>

export const createHostWays = (
  known: KnownVersions,
  { setAside, diagnose }: SetAsideHere,
): HostWays => ({
  files({ tenant, root, rootIdentity }, without = []) {
    const place = setAside?.()
    const kept = place && { ...place, tenant, ...(diagnose && { diagnose }) }
    const out = without.map(each => ({ root: each, below: 'all' as const }))
    const except = out.length === 0 ? {} : { except: { read: out } }
    return createHostFiles({ read: root, write: root, ...except }, rootIdentity, kept)
  },
  isHostAway: () => setAside !== undefined && setAside() === undefined,
  known,
})

export async function reach(ways: HostWays, at: Root, path: string, namedAt = path) {
  return {
    files: ways.files(at),
    request: { ...FROM_HERE, path, named: await hostObjectToken(namedAt) },
  }
}

export function fileRefusal({ stat }: Met) {
  if (stat.isSymbolicLink()) return refused('is-link')
  if (!stat.isFile()) return refused('not-a-file')
  return stat.size > BigInt(READ_MOST_BYTES) ? refused('too-large') : null
}

type Reached = Awaited<ReturnType<typeof reach>>

export async function refusalWhenStillShared(ways: HostWays, at: ContentsAt, { path, stat }: Met) {
  if (stat.nlink <= 1n) return null
  const { files, request } = await reach(ways, at, path)
  const read = await files.read({ ...request, limitBytes: 0 })
  return read.kind === 'rejected' && read.reason === 'notAuthorized' ? refused('shared') : CHANGING
}

async function readWhole(
  { files, request }: Reached,
  range: FileRange,
  size: number,
  signal: AbortSignal | undefined,
) {
  const digest = versionDigest()
  const counted = lineCount()
  const kept: Uint8Array[] = []
  for (let offset = 0; ;) {
    if (signal?.aborted === true) return STOPPED
    const read = await files.read({ ...request, offsetBytes: offset, limitBytes: SEGMENT_BYTES })
    if (read.kind !== 'done') return failureOf(read)
    const { bytes, nextOffsetBytes, eof } = read.value
    digest.add(bytes)
    if (range.countsLines === true) counted.add(bytes)
    const part = bytes.subarray(
      Math.max(0, range.from - offset),
      Math.max(0, range.from + range.bytes - offset),
    )
    if (part.byteLength > 0) kept.push(part)
    if (eof) break
    if (nextOffsetBytes >= size) return CHANGING
    offset = nextOffsetBytes
  }
  return {
    kind: 'whole' as const,
    version: digest.version(),
    part: Buffer.concat(kept),
    ...(range.countsLines === true && { lines: counted.lines() }),
  }
}

type Whole = Readonly<{ kind: 'whole'; version: ContentVersion; part: Uint8Array; lines?: number }>

async function readPart({ files, request }: Reached, { from, bytes }: FileRange) {
  const read = await files.read({ ...request, offsetBytes: from, limitBytes: bytes })
  return read.kind === 'done' ? read.value.bytes : failureOf(read)
}

export async function readFile(
  ways: HostWays,
  at: ContentsAt,
  met: Met,
  range: FileRange,
  signal?: AbortSignal,
): Promise<Attempt<FilePart>> {
  const { known } = ways
  const reached = await reach(ways, at, met.path)
  const version = known.of(met.stat)
  const read: Whole | Attempt<never> =
    version === undefined || range.countsLines === true
      ? await readWhole(reached, range, Number(met.stat.size), signal)
      : await readPart(reached, range).then(part =>
          part instanceof Uint8Array ? { kind: 'whole' as const, version, part } : part,
        )
  if (read.kind !== 'whole') return read
  const after = await meet(at)
  if (after.kind !== 'met' || stampOf(after.stat) !== stampOf(met.stat)) return CHANGING
  known.keep(met.stat, read.version)
  const value = {
    version: read.version,
    bytes: Number(met.stat.size),
    from: range.from,
    part: Uint8Array.from(read.part),
    ...(read.lines !== undefined && { lines: read.lines }),
  }
  return { kind: 'read', value }
}
