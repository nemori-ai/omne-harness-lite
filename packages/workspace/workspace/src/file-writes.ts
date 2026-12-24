import type { Access, TenantId } from '@omne-harness/legal-identity'
import {
  relativePath,
  ROOT_PATH,
  type ContentRole,
  type ContentsWrite,
  type ContentsWritten,
  type CopyStore,
  type FileChange,
  type FilesToMerge,
  type FileWrite,
  type InstanceAt,
  type InstanceId,
  type MergeAnswer,
  type NotReached,
  type PartsWanted,
  type RelativePath,
  type WorkspaceContents,
  type WorkspaceFileNews,
  type WorkspaceFileWrites,
  type WorkspaceInstances,
  type WriteAnswer,
  type WriteEnd,
  type WriteName,
} from '@omne-harness/workspace-contract'
import { createContentParts, versionOf, type PartsOptions } from './content-parts.ts'
import { digestOf, NOT_PERMITTED, tenantText, textOfTenant, unavailable } from './gate.ts'
import { INSTANCE_REPLACED, rootOf, type Root } from './instance-place.ts'
import { createWriteRegister, nameKey, type NamedWrite } from './write-register.ts'

export type FileWritesDependencies<P> = Readonly<{
  instances: Pick<WorkspaceInstances<P>, 'verify'>
  contents: Pick<WorkspaceContents, 'write'>
  copies: CopyStore
  news: Pick<WorkspaceFileNews, 'tell'>
  now: () => number
  parts: PartsOptions
}>

export type FileWrites<P> = WorkspaceFileWrites<P> &
  Readonly<{
    /** This process has answered for the tenant since then; what was written before it cannot tell. */
    heldSince(tenant: TenantId, sinceMs: number): void
    /** Takes nothing up any more, and ends once every write under way has. */
    close(): Promise<void>
  }>

/** How many writes of a tenant can be told of afterwards. */
const REMEMBERED = 1_000
const CLOSING = unavailable('closing')
const BAD_REQUEST = { kind: 'refused', reason: 'bad-request' } as const
const BAD_PATH = { kind: 'refused', reason: 'bad-path' } as const

const isName = ({ id, atMs }: WriteName) =>
  id !== '' && id.length <= 128 && Number.isSafeInteger(atMs) && atMs >= 0

type Asked = Readonly<{ path: RelativePath; to: RelativePath | null }>

/** The root is neither written over nor moved nor removed. */
function askedAt(path: string, write: FileWrite): Asked | null {
  const at = relativePath(path)
  const to = write.kind === 'move' ? relativePath(write.to) : null
  if (at === null || at === ROOT_PATH || to === ROOT_PATH) return null
  return write.kind === 'move' && to === null ? null : { path: at, to }
}

/** The same request reads the same, however its content was given. */
const requestDigest = ({ path, to }: Asked, write: FileWrite): string =>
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

function changeOf({ path, to }: Asked, by: FileChange['by']): FileChange {
  return to === null
    ? { files: [path], moved: [], by }
    : { files: [path, to], moved: [{ from: path, to }], by }
}

const endOf = (written: ContentsWritten): WriteEnd =>
  written.kind === 'replaced' ? INSTANCE_REPLACED : written

export function createFileWrites<P>(deps: FileWritesDependencies<P>): FileWrites<P> {
  const { instances, contents, copies, news } = deps
  const register = createWriteRegister({ now: deps.now, remembered: REMEMBERED })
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
    { to }: Asked,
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

  async function run(
    instance: InstanceId,
    asked: Asked,
    write: () => Promise<ContentsWritten>,
    by: FileChange['by'],
  ): Promise<WriteEnd> {
    const end = await write().then(endOf, (): WriteEnd => ({ kind: 'unknown' }))
    if (end.kind === 'written') news.tell({ instance, change: changeOf(asked, by) })
    if (end.kind === 'unknown') news.tell({ instance, change: null })
    return end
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
      if (standing.kind !== 'new') return standing
      const ready = assembled(place, asked, write)
      if (ready.kind !== 'write') return ready
      parts.drop(partsKey(place))
      const { root } = place
      return register.take(place.tenant, named, () =>
        run(at.instance, asked, () => contents.write({ ...root, path: asked.path }, ready.write), {
          tenant: access.tenant,
          name: by,
        }),
      )
    },

    async fate(access, at, name) {
      const place = await reached(access, at, name)
      if (place.kind !== 'reached') return place
      parts.drop(partsKey(place))
      return register.fate(place.tenant, { key: place.key, atMs: name.atMs })
    },

    async sendPart(access, at, name, part) {
      const place = await reached(access, at, name)
      if (place.kind !== 'reached') return place
      const { kind } = register.standing(place.tenant, { ...place, atMs: name.atMs, asked: '' })
      if (kind !== 'new' && kind !== 'forgotten') return { kind: 'too-late' }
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

    async close() {
      isClosing = true
      parts.close()
      await register.settled()
    },
  }
}
