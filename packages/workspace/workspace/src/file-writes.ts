import type { Access, TenantId } from '@omne-harness/legal-identity'
import {
  relativePath,
  ROOT_PATH,
  type ContentRole,
  type ContentsWrite,
  type CopyStore,
  type FilesToMerge,
  type FileWrite,
  type InstanceAt,
  type MergeAnswer,
  type NotReached,
  type PartsWanted,
  type WorkspaceFileWrites,
  type WorkspaceInstances,
  type WriteAnswer,
  type WriteName,
} from '@omne-harness/workspace-contract'
import { createContentParts, versionOf, type PartsOptions } from './content-parts.ts'
import { digestOf, NOT_PERMITTED, tenantText, textOfTenant, unavailable } from './gate.ts'
import { rootOf, type Root } from './instance-place.ts'
import { createWriteRegister, nameKey, type NamedWrite } from './write-register.ts'
import {
  createWriteTelling,
  type AskedWrite,
  type WriteTellingDependencies,
} from './write-telling.ts'

export type FileWritesDependencies<P> = Readonly<{
  instances: Pick<WorkspaceInstances<P>, 'verify'>
  copies: CopyStore
  now: () => number
  parts: PartsOptions
}> &
  WriteTellingDependencies<P>

export type FileWrites<P> = WorkspaceFileWrites<P> &
  Readonly<{
    /** This process has answered for the tenant since then; what was written before it cannot tell. */
    heldSince(tenant: TenantId, sinceMs: number): void
    takeUp(tenant: TenantId): void
    /** While writes are under way for the tenant, none is taken up. None is forgotten before it ended, nor waited for too long. */
    letGo(tenant: TenantId): Promise<void>
    /** Takes nothing up any more, and ends once every write under way has. */
    close(): Promise<void>
  }>

const REMEMBERED = 1_000
const LET_GO_WITHIN_MS = 15_000
const CLOSING = unavailable('closing')
const BAD_REQUEST = { kind: 'refused', reason: 'bad-request' } as const
const BAD_PATH = { kind: 'refused', reason: 'bad-path' } as const

const isName = ({ id, atMs }: WriteName) =>
  id !== '' && id.length <= 128 && Number.isSafeInteger(atMs) && atMs >= 0

/** The root is neither written over nor moved nor removed. */
function askedAt(path: string, write: FileWrite): AskedWrite | null {
  const at = relativePath(path)
  const to = write.kind === 'move' ? relativePath(write.to) : null
  if (at === null || at === ROOT_PATH || to === ROOT_PATH) return null
  return write.kind === 'move' && to === null ? null : { path: at, to }
}

/** The same request reads the same, however its content was given. */
const requestDigest = ({ path, to }: AskedWrite, write: FileWrite): string =>
  digestOf({
    path,
    to,
    kind: write.kind,
    ...(write.kind === 'put' && {
      over: write.over,
      content:
        write.content.kind === 'whole' ? versionOf(write.content.bytes) : write.content.version,
    }),
    ...((write.kind === 'move' || write.kind === 'remove') && { seen: write.seen }),
  })

export function createFileWrites<P>(deps: FileWritesDependencies<P>): FileWrites<P> {
  const { instances, copies } = deps
  const { run, recorded } = createWriteTelling(deps)
  const register = createWriteRegister({
    now: deps.now,
    after: deps.parts.after,
    remembered: REMEMBERED,
    letGoWithinMs: LET_GO_WITHIN_MS,
  })
  const parts = createContentParts(deps.parts)
  let isClosing = false

  type Reached = Readonly<{ kind: 'reached'; tenant: string; key: string; root: Root }>

  async function reached(
    access: Access<P>,
    at: InstanceAt,
    name: WriteName,
  ): Promise<Reached | typeof BAD_REQUEST | NotReached> {
    const tenant = tenantText(access)
    if (tenant === null) return NOT_PERMITTED
    const place = await rootOf(instances, access, at)
    if (place.kind !== 'root') return place
    if (!isName(name)) return BAD_REQUEST
    if (isClosing) return CLOSING
    return { kind: 'reached', tenant, key: nameKey(at.instance, name), root: place.root }
  }

  const partsKey = ({ tenant, key }: Reached) => `${tenant} ${key}`

  /** The write as it goes to the files: a content sent in parts put together. */
  function assembled(
    place: Reached,
    { to }: AskedWrite,
    write: FileWrite,
  ):
    | Readonly<{ kind: 'write'; write: ContentsWrite }>
    | Extract<WriteAnswer, { kind: 'refused' }>
    | PartsWanted {
    if (write.kind !== 'put')
      return {
        kind: 'write',
        write: write.kind === 'move' ? { ...write, to: to ?? ROOT_PATH } : write,
      }
    const given = parts.read(partsKey(place), 'content', write.content)
    return given.kind === 'content'
      ? { kind: 'write', write: { kind: 'put', bytes: given.bytes, over: write.over } }
      : given
  }

  function mergeable(place: Reached, given: FilesToMerge) {
    const read = (of: Exclude<ContentRole, 'content'>) => parts.read(partsKey(place), of, given[of])
    const [base, left, right] = [read('base'), read('left'), read('right')]
    if (base.kind !== 'content') return base
    if (left.kind !== 'content') return left
    if (right.kind !== 'content') return right
    const versions = { base: base.bytes, left: left.bytes, right: right.bytes }
    return { kind: 'versions', versions } as const
  }

  return {
    async write(access, at, name, write, by) {
      const place = await reached(access, at, name)
      if (place.kind !== 'reached') return place
      const asked = askedAt(at.path, write)
      if (asked === null) return BAD_PATH
      const named: NamedWrite = {
        key: place.key,
        atMs: name.atMs,
        asked: requestDigest(asked, write),
      }
      const standing = register.standing(place.tenant, named)
      if (standing.kind === 'taken') return standing.end
      if (standing.kind === 'other') return { kind: 'refused', reason: 'name-taken' }
      if (standing.kind === 'ahead') parts.drop(partsKey(place))
      if (standing.kind !== 'new') return standing
      const ready = assembled(place, asked, write)
      if (ready.kind !== 'write') return ready
      parts.drop(partsKey(place))
      const { root } = place
      return register.take(place.tenant, named, () =>
        run(ready.write, asked, { access, at, name, by, root }),
      )
    },

    async fate(access, at, name) {
      const place = await reached(access, at, name)
      if (place.kind !== 'reached') return place
      parts.drop(partsKey(place))
      const fate = await register.fate(place.tenant, { key: place.key, atMs: name.atMs })
      if (fate.kind !== 'forgotten') return fate
      const found = await recorded(access, at, name).catch(() => unavailable('store'))
      if (found === null) return fate
      return found.kind === 'written' ? { kind: 'ended', end: found } : found
    },

    async sendPart(access, at, name, part) {
      const place = await reached(access, at, name)
      if (place.kind !== 'reached') return place
      const standing = register.standing(place.tenant, { ...place, atMs: name.atMs, asked: '' })
      const { kind } = standing
      if (kind === 'unavailable') return standing
      if (kind !== 'new' && kind !== 'forgotten' && kind !== 'ahead') return { kind: 'too-late' }
      const answer = parts.put(partsKey(place), part)
      return answer === 'bad-request' || answer === 'wrong-digest'
        ? { kind: 'refused', reason: answer }
        : { kind: answer }
    },

    async merge(access, at, name, given): Promise<MergeAnswer> {
      const place = await reached(access, at, name)
      if (place.kind !== 'reached') return place
      const ready = mergeable(place, given)
      if (ready.kind !== 'versions') return ready
      parts.drop(partsKey(place))
      const merged = await copies.mergeFile(ready.versions)
      if (merged.kind === 'unavailable') return unavailable('merge')
      if (merged.kind !== 'merged') return merged
      const { content, ...rest } = merged
      return { ...rest, version: versionOf(content), bytes: content.byteLength }
    },

    heldSince(tenant, sinceMs) {
      const text = textOfTenant(tenant)
      if (text !== null) register.heldSince(text, sinceMs)
    },

    takeUp(tenant) {
      const text = textOfTenant(tenant)
      if (text !== null) register.takeUp(text)
    },

    async letGo(tenant) {
      const text = textOfTenant(tenant)
      if (text !== null) await register.letGo(text)
    },

    async close() {
      isClosing = true
      parts.close()
      await register.settled()
    },
  }
}
