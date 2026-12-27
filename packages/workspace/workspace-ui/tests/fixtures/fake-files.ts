import type { ClientOf } from '@omne-harness/sdk/core'
import type { WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import { readTenantText } from '@omne-harness/public-contract'
import { fakeConventions } from './fake-conventions.ts'
import { fakeWrites, versionOf, type FakeChange } from './fake-writes.ts'

export { versionOf } from './fake-writes.ts'

export const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
export const tenant = readTenantText(TENANT)!

type Client = ClientOf<WorkspaceProtocol>
type Asked = Readonly<{ operation: string; path: string; body: Record<string, unknown> }>
type Hit = Readonly<{
  path: string
  kind: 'file' | 'directory'
  line: Readonly<{ number: number; excerpt: string }> | null
}>
type Special = Readonly<{ kind: 'link' | 'directory' }> | Readonly<{ refused: string }>

export type RecordedFile =
  | Readonly<{ kind: 'written'; path: string; version?: string }>
  | Readonly<{ kind: 'removed'; path: string }>
  | Readonly<{ kind: 'moved'; from: string; path: string }>
type Who = 'person' | 'agent' | 'another-participant'
/** So few that a test reads on over several pages. */
const CHANGES_AT_ONCE = 2

const DIRECTORY = Symbol('directory')
const text = new TextEncoder()
export const settle = () => new Promise<void>(resolve => setTimeout(resolve, 0))

/** The files of one instance, kept in memory and answered by `workspace/v1`: change them, then `tell`. */
export function fakeFiles(files: Record<string, string | Special>, page = 500) {
  const held = new Map(Object.entries(files))
  const marks = new Map<string, string>()
  let marked = 0
  const markAt = (path: string): string => {
    const mark = marks.get(path) ?? `mark-${String((marked += 1))}`
    marks.set(path, mark)
    return mark
  }
  let isTooLarge = false
  const meanwhile = new Map<string, () => void>()
  const asked: Asked[] = []
  const heard = new Set<(end?: unknown, change?: FakeChange) => void>()
  const writing = fakeWrites(held)
  const conventions = fakeConventions(held)
  let offline = false
  const refusals = new Map<string, (body: Record<string, unknown>) => boolean>()
  let opened = 0
  const recorded: unknown[] = []

  const keep = (who: Who, ...files: readonly RecordedFile[]) =>
    void recorded.push({
      position: recorded.length + 1,
      by: { kind: who },
      files: files.map(file => (file.kind === 'written' ? { version: null, ...file } : file)),
    })
  const isDirectory = (path: string) => [...held.keys()].some(at => at.startsWith(inside(path)))
  const inside = (path: string) => (path === '.' ? '' : `${path}/`)
  const namesIn = (path: string) => {
    const start = inside(path)
    const names = new Map<string, 'file' | 'directory' | 'link'>()
    for (const [at, content] of held) {
      if (!at.startsWith(start)) continue
      const [name = '', ...rest] = at.slice(start.length).split('/')
      const kind = typeof content === 'object' && 'kind' in content ? content.kind : 'file'
      // As the service has it: what git keeps is not listed, and can be looked at.
      if (name !== '' && name !== '.git') names.set(name, rest.length > 0 ? 'directory' : kind)
    }
    return [...names].sort(([a], [b]) => (a < b ? -1 : 1))
  }
  const answer = async (
    operation: string,
    body: Record<string, unknown>,
    make: (path: string) => unknown,
  ) => {
    const path = String(body['path'])
    asked.push({ operation, path, body })
    await Promise.resolve()
    meanwhile.get(operation)?.()
    meanwhile.delete(operation)
    if (offline) return { outcome: 'unavailable' }
    return refusals.get(operation)?.(body) === true ? { outcome: 'basis-unavailable' } : make(path)
  }
  const absent = { outcome: 'not-found', body: { what: 'path' } }

  const client = {
    'list-files': (body: { after?: string } & Record<string, unknown>) =>
      answer('list-files', body, path => {
        const refused = held.get(path)
        if (typeof refused === 'object' && 'refused' in refused)
          return { outcome: 'invalid', body: { reason: refused.refused } }
        const all = namesIn(path)
        if (!isDirectory(path) && path !== '.' && !held.has(path)) return absent
        const { after } = body
        const left = after === undefined ? all : all.filter(([name]) => name > after)
        const entries = left.slice(0, page).map(([name, kind]) => ({
          name,
          kind,
          ignored: name === 'node_modules',
          ...(kind === 'link' ? {} : { modifiedMs: writing.times.get(inside(path) + name) ?? 1 }),
          ...(kind === 'file' ? { bytes: 1 } : {}),
        }))
        const next = left.length > page ? (entries.at(-1)?.name ?? null) : null
        return { outcome: 'succeeded', body: { entries, skipped: [], next } }
      }),
    'read-file': (body: { from: number; limit: number } & Record<string, unknown>) =>
      answer('read-file', body, path => {
        const content = held.get(path)
        if (content === undefined) return absent
        if (typeof content === 'object')
          return {
            outcome: 'invalid',
            body: { reason: 'refused' in content ? content.refused : 'is-link' },
          }
        const bytes = text.encode(content)
        return {
          outcome: 'succeeded',
          body: {
            version: versionOf(content),
            bytes: bytes.byteLength,
            from: body.from,
            part: bytes.slice(body.from, body.from + body.limit),
          },
        }
      }),
    'look-at-file': (body: Record<string, unknown>) =>
      answer('look-at-file', body, path => {
        const content = held.get(path)
        const saving = writing.saving === null ? {} : { saving: writing.saving }
        if (content === undefined && isDirectory(path))
          return {
            outcome: 'succeeded',
            body: { kind: 'directory', modifiedMs: 1, ignored: false, ...saving },
          }
        if (content === undefined) return absent
        if (typeof content === 'object' && 'refused' in content)
          return { outcome: 'invalid', body: { reason: content.refused } }
        const look = { kind: 'file', bytes: 1, modifiedMs: 1, ignored: false, ...saving }
        return { outcome: 'succeeded', body: { ...look, mark: markAt(path) } }
      }),
    'seek-file': (body: Record<string, unknown>) =>
      answer('seek-file', body, () => {
        const [path = null] = [...marks]
          .filter(([at, mark]) => mark === body['mark'] && held.has(at))
          .map(([at]) => at)
        const sought = isTooLarge ? { path: null, isWhole: false } : { path, isWhole: true }
        return { outcome: 'succeeded', body: sought }
      }),
    ...Object.fromEntries(
      Object.entries({ ...writing.operations, ...conventions.operations }).map(
        ([operation, make]) => [
          operation,
          (body: Record<string, unknown>) => answer(operation, body, () => make(body as never)),
        ],
      ),
    ),
    'find-files': (
      body: Record<string, unknown> & {
        pattern: { by: string; name?: string; text?: string }
        after?: { path: string; line?: number }
        limit: number
      },
    ) =>
      answer('find-files', body, path => {
        const { pattern, after, limit } = body
        const wanted = (pattern.name ?? pattern.text ?? '').toLowerCase()
        const isNamed = namedBy(wanted)
        const above = new Set(
          [...held.keys()].flatMap(at =>
            at
              .split('/')
              .flatMap((_, depth, parts) => (depth === 0 ? [] : parts.slice(0, depth).join('/'))),
          ),
        )
        const directories = [...above].map(at => [at, DIRECTORY] as const)
        const all = [...held, ...directories]
          .filter(([at]) => at.startsWith(inside(path)))
          .sort(([a], [b]) => (a < b ? -1 : 1))
          .flatMap(([at, content]): Hit[] => {
            if (pattern.by === 'name')
              return isNamed(at.toLowerCase())
                ? [{ path: at, kind: content === DIRECTORY ? 'directory' : 'file', line: null }]
                : []
            return typeof content === 'string'
              ? content
                  .split('\n')
                  .flatMap((excerpt, index) =>
                    excerpt.toLowerCase().includes(wanted)
                      ? [{ path: at, kind: 'file', line: { number: index + 1, excerpt } }]
                      : [],
                  )
              : []
          })
        const from =
          after === undefined
            ? 0
            : all.findIndex(hit => hit.path === after.path && hit.line?.number === after.line) + 1
        const hits = all.slice(from, from + limit)
        const last = hits.at(-1)
        const more = from + limit < all.length && last !== undefined
        return {
          outcome: 'succeeded',
          body: {
            hits,
            skipped: pattern.by === 'text' && body['everything'] !== true ? IGNORED : [],
            end: more
              ? {
                  kind: 'more',
                  after: { path: last.path, ...(last.line && { line: last.line.number }) },
                  stopped: 'hits',
                }
              : { kind: 'complete' },
          },
        }
      }),
    'read-changes': (body: { after: number } & Record<string, unknown>) =>
      answer('read-changes', body, () => {
        const read = recorded.slice(body.after, body.after + CHANGES_AT_ONCE)
        const changes = read.filter(change => change !== null)
        const position = Math.max(
          body.after,
          Math.min(body.after + CHANGES_AT_ONCE, recorded.length),
        )
        const isAll = position >= recorded.length
        const isWhole = changes.length === read.length
        return { outcome: 'succeeded', body: { changes, position, isAll, isWhole } }
      }),
    observe: {
      'observe-files': (_at: unknown, { signal }: { signal: AbortSignal }) => {
        opened += 1
        if (offline) return ended({ kind: 'unavailable' })
        const waiting: unknown[] = [{ kind: 'changed' }]
        let wake: () => void = () => undefined
        let end: unknown
        const hear = (ended?: unknown, change?: FakeChange) => {
          if (ended === undefined)
            waiting.push({ kind: 'changed', ...(change !== undefined && { change }) })
          else end = ended
          wake()
        }
        heard.add(hear)
        signal.addEventListener('abort', () => {
          heard.delete(hear)
          wake()
        })
        return (async function* () {
          while (!signal.aborted && end === undefined) {
            const frame = waiting.shift()
            if (frame === undefined) await new Promise<void>(resolve => (wake = resolve))
            else yield frame
          }
          heard.delete(hear)
          return end ?? { kind: 'aborted' }
        })()
      },
    },
  } as unknown as Client

  return {
    client,
    asked,
    write: (path: string, content: string | Special) => void held.set(path, content),
    remove(path: string) {
      held.delete(path)
      marks.delete(path)
    },
    /** A command moves it, or another program: it stays the same file, and nothing is recorded or told. */
    slip(from: string, to: string) {
      for (const path of [...held.keys()].filter(
        at => at === from || at.startsWith(inside(from)),
      )) {
        const there = to + path.slice(from.length)
        held.set(there, held.get(path)!)
        marks.set(there, markAt(path))
        held.delete(path)
        marks.delete(path)
      }
    },
    /** Something happens while this is asked the next time. */
    meanwhile: (operation: string, run: () => void) => void meanwhile.set(operation, run),
    /** There is more to look through than there is time for. */
    tooLargeToSeek: (now: boolean) => void (isTooLarge = now),
    held: (path: string) => held.get(path),
    below: (path: string) =>
      [...held.keys()].filter(at => at === path || at.startsWith(inside(path))),
    writing,
    conventions,
    /** Says that files may have changed, to whoever observes, and which when that is known. */
    tell: (change?: FakeChange) => {
      for (const each of heard) each(undefined, change)
    },
    /** It is recorded, and nobody who listens is told. */
    unheard: keep,
    /** A change that went through the service: it is recorded and told of. */
    record(who: Who, ...files: readonly RecordedFile[]) {
      const by = { kind: who }
      keep(who, ...files)
      const moved = files.flatMap(file =>
        'from' in file ? [{ from: file.from, to: file.path }] : [],
      )
      const told = who === 'another-participant' ? by : { kind: 'named', name: who, who }
      const change = {
        files: files.flatMap(file => ('from' in file ? [file.from, file.path] : [file.path])),
        moved,
        by: told,
      }
      for (const each of heard) each(undefined, change)
    },
    /** A change that no record tells of: it only leaves its place empty. */
    miss() {
      recorded.push(null)
      for (const each of heard) each()
    },
    /** The connection is lost: what observes ends, and every read fails, until it is back. */
    offline: (now: boolean) => {
      offline = now
      if (now) for (const each of heard) each({ kind: 'uncertain' })
    },
    /** What the server will not answer now, though it is there. */
    refuse: (operation: string, when: (body: Record<string, unknown>) => boolean) =>
      void refusals.set(operation, when),
    /** Ends what observes, for good or not. */
    end: (end: unknown) => {
      for (const each of heard) each(end)
    },
    observers: () => heard.size,
    observations: () => opened,
    paths: (operation: string) =>
      asked.filter(each => each.operation === operation).map(each => each.path),
  }
}

// oxlint-disable-next-line require-yield -- an observation that was never opened gives no frame
async function* ended(end: unknown) {
  return end
}

/** As the server judges what a person typed: as it stands in the name, or with any text in the place of each star. */
function namedBy(wanted: string): (path: string) => boolean {
  const star = wanted
    .split('*')
    .map(part => part.replaceAll(/[\\^$.|?+()[\]{}]/gu, '\\$&'))
    .join('.*')
  const starred = wanted.includes('*') ? new RegExp(`^${star}$`, 'su') : null
  return path => {
    const name = wanted.includes('/') ? path : (path.split('/').at(-1) ?? '')
    return name.includes(wanted) || (starred?.test(name) ?? false)
  }
}

const IGNORED = [{ why: 'ignored', count: 2, first: ['node_modules'] }]

export const place = (given: Record<string, unknown> = {}) => ({
  workspace: 'wsp_1',
  instance: 'wsi_1',
  subdirectory: null,
  name: 'shop',
  writable: true,
  standing: { kind: 'usable' as const },
  ...given,
})
