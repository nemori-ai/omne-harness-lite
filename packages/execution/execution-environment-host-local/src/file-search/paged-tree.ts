import { lstat } from 'node:fs/promises'
import {
  excludedRoots,
  type FacilityResult,
  type FileIdentity,
  type FileInformation,
  type FileRequest,
  type FileSystemFacility,
  type HandleGeneration,
  type ObjectToken,
} from '@omne-harness/execution-environment-contract'
import { sharesBytes } from '../excluded-paths.ts'
import { reject } from '../host-paths.ts'
import { isListPosition, outsideReads, pageLimit, searchAsked, type SearchBounds } from './ask.ts'
import { byBytes, childPath } from './names.ts'
import { createSkips } from './skips.ts'
import { walkSearch, type SearchedDirectory } from './walk.ts'

/** A helper reads the whole directory at each call, so it is not asked for fewer entries than this. */
const PROBE = 200
const SEARCH_PAGE = 1000
const ATTEMPTS = 3

export type EntryMetadata = Readonly<{
  token: string
  version: string
  size: number
  modified: number
  type: FileInformation['type']
  name: string
}>

type Refused = FacilityResult<never>

const isGone = (refused: Refused) =>
  refused.kind === 'rejected' &&
  (refused.reason === 'notFound' || refused.reason === 'notDirectory')
type Window = Readonly<{ offset: number; limit: number }>

export type OffsetPage = Readonly<{
  kind: 'page'
  info: EntryMetadata
  entries: readonly EntryMetadata[]
  more: boolean
  visits: Readonly<{ verifiedDirectories?: readonly string[] }>
}>

export type NativeTree = Readonly<{
  page(request: FileRequest<unknown>, window: Window): Promise<OffsetPage | Refused>
  content(
    request: FileRequest<unknown>,
    limitBytes: number,
  ): Promise<Readonly<{ kind: 'content'; bytes: Uint8Array; eof: boolean }> | Refused>
}>

export function describeMetadata(issue: (object: ObjectToken) => HandleGeneration) {
  const identity = (info: EntryMetadata): FileIdentity => {
    const object = { token: info.token }
    return { object, version: info.version, handle: issue(object) }
  }
  const information = (info: EntryMetadata): FileInformation => ({
    ...identity(info),
    type: info.type,
    sizeBytes: info.size,
    modifiedMs: info.modified,
  })
  return { identity, information }
}

type Found = Readonly<{ page: OffsetPage; entries: readonly EntryMetadata[]; end: number }>

function narrowing(from: number) {
  let [low, high, at, step] = [0, Number.POSITIVE_INFINITY, from, PROBE]
  return {
    at: () => at,
    /** False when the directory changed under the search for the place. */
    narrow(side: 'before' | 'after', entries: number): boolean {
      if (side === 'before') high = at
      else low = at + Math.max(1, entries - 1)
      if (low >= high) return false
      at = high === Number.POSITIVE_INFINITY ? low + step : low + Math.floor((high - low) / 2)
      step *= 2
      return true
    },
  }
}

/** Offsets move when entries come and go, so a page counts only when it holds the last entry up to the name, or starts at the first. */
async function pageAfter(
  native: NativeTree,
  request: FileRequest<unknown>,
  asked: Readonly<{ after: string | undefined; limit: number; hint: number }>,
): Promise<Found | Refused> {
  const { after } = asked
  const limit = Math.max(asked.limit, PROBE) + 1
  let refused: Refused = reject(request.requestId, 'conflict')
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const place = narrowing(attempt === 0 ? asked.hint : 0)
    for (let near = true; near;) {
      const offset = place.at()
      const page = await native.page(request, { offset, limit })
      if (page.kind !== 'page') {
        if (page.kind !== 'unknown') return page
        refused = page
        break
      }
      const first = page.entries.findIndex(
        entry => after === undefined || byBytes(entry.name, after) > 0,
      )
      const end = offset + page.entries.length
      if (first > 0 || (first === 0 && offset === 0))
        return { page, entries: page.entries.slice(first), end }
      if (first < 0 && !page.more && (page.entries.length > 0 || offset === 0))
        return { page, entries: [], end }
      near = place.narrow(
        first < 0 && page.entries.length > 0 ? 'after' : 'before',
        page.entries.length,
      )
    }
  }
  return refused
}

type Listed = Readonly<{
  info: EntryMetadata
  visits: OffsetPage['visits']
  entries: readonly EntryMetadata[]
}>

async function wholeDirectory(
  native: NativeTree,
  request: FileRequest<unknown>,
): Promise<(Listed & { kind: 'listed' }) | Refused> {
  const entries: EntryMetadata[] = []
  let hint = 0
  for (;;) {
    const after = entries.at(-1)?.name
    const found = await pageAfter(native, request, { after, limit: SEARCH_PAGE, hint })
    if ('kind' in found) return found
    entries.push(...found.entries)
    const { info, visits, more } = found.page
    if (!more) return { kind: 'listed', info, visits, entries }
    hint = found.end - 1
  }
}

/** The helpers refuse a file with a second name and one that may not be read with the same word. */
async function whyRefused(path: string): Promise<'shared' | 'unreadable'> {
  const stat = await lstat(path).catch(() => undefined)
  return stat !== undefined && stat.nlink > 1 ? 'shared' : 'unreadable'
}

function pagedDirectory(
  native: NativeTree,
  unshared: boolean,
  request: FileRequest<unknown>,
  listed: readonly EntryMetadata[],
): SearchedDirectory {
  const known = new Map(listed.map(entry => [entry.name, entry]))
  const asking = (name: string): FileRequest<unknown> => ({
    ...request,
    path: childPath(request.path, name),
    named: { token: known.get(name)!.token },
  })
  return {
    names: [...known.keys()],
    // The helpers leave such names out without telling.
    undecodable: [],
    close: async () => undefined,
    async look(name) {
      const { token, type } = known.get(name)!
      return { object: { token }, type }
    },
    async read(name, maxBytes) {
      if (known.get(name)!.size > maxBytes) return 'tooLarge'
      const asked = asking(name)
      if (unshared && (await sharesBytes(asked.path))) return 'shared'
      const content = await native.content(asked, maxBytes)
      if (content.kind === 'content') return content.eof ? content.bytes : 'tooLarge'
      if (isGone(content)) return 'gone'
      return content.kind === 'rejected' && content.reason === 'notAuthorized'
        ? whyRefused(asked.path)
        : 'unreadable'
    },
    async enter(name) {
      const asked = asking(name)
      const below = await wholeDirectory(native, asked)
      if (below.kind === 'listed') return pagedDirectory(native, unshared, asked, below.entries)
      return isGone(below) ? 'gone' : 'unreadable'
    },
  }
}

const copied = (request: FileRequest<unknown>): FileRequest<unknown> => ({
  requestId: request.requestId,
  access: request.access,
  origin: request.origin,
  binding: { ...request.binding },
  path: request.path,
  named: request.named && { ...request.named },
  ...(request.observeDirectory && { observeDirectory: true }),
})

export function createPagedTree(
  native: NativeTree,
  options: SearchBounds & Readonly<{ issue(object: ObjectToken): HandleGeneration }>,
): Pick<FileSystemFacility<unknown>, 'list' | 'search'> {
  const { identity, information } = describeMetadata(options.issue)
  const { listPageLimit } = options.limits
  const unshared = excludedRoots(options.scope, 'read').length > 0
  return {
    async list(original) {
      const request = copied(original)
      const { requestId, path } = request
      const limit = pageLimit(original.limit, listPageLimit)
      const { after } = original
      if (limit === undefined || !isListPosition(after)) return reject(requestId, 'invalidInput')
      const found = await pageAfter(native, request, { after, limit, hint: 0 })
      if ('kind' in found) return found
      const outside = outsideReads(options.scope, path)
      const skips = createSkips()
      const page = found.entries.slice(0, limit)
      const inside = page.filter(entry => {
        const child = childPath(path, entry.name)
        if (outside(child)) skips.add('outsideScope', child)
        return !outside(child)
      })
      const more = page.length < found.entries.length || found.page.more
      const next = more ? page.at(-1)?.name : undefined
      return {
        kind: 'done',
        ...found.page.visits,
        requestId,
        value: {
          directory: identity(found.page.info),
          entries: inside.map(entry => ({ ...information(entry), name: entry.name })),
          skipped: skips.all(),
          ...(next !== undefined && { next }),
        },
      }
    },
    async search(original) {
      const request = copied(original)
      const { requestId } = request
      const asked = searchAsked(original, options)
      if ('kind' in asked) return asked
      const start = await wholeDirectory(native, request)
      if (start.kind !== 'listed') return start
      const found = await walkSearch(
        pagedDirectory(native, unshared, request, start.entries),
        asked,
      )
      const value = { root: identity(start.info), ...found }
      return { kind: 'done', ...start.visits, requestId, value }
    },
  }
}
