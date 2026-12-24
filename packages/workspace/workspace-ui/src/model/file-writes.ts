import {
  bytesOf,
  digestOf,
  type FileContent,
  type LineSpan,
  type MergeAnswer,
  type MergeRequest,
} from '@omne-harness/file-view-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import type { FileAt } from './file-reads.ts'
import type { WatchedInstance } from './file-watch.ts'
import { writeNameOf, type SaveNames } from './save-names.ts'
import { readRefusal, unusable, writeRefusal } from './words.ts'

type Client = Pick<
  ClientOf<WorkspaceProtocol>,
  'write-file' | 'query-write-file' | 'send-file-part' | 'merge-files'
>
type Body<K extends keyof Client> = Parameters<Client[K]>[0]
type Answer<K extends keyof Client> = Awaited<ReturnType<Client[K]>>
type Given = Body<'merge-files'>['base']
type Role = Body<'send-file-part'>['of']
type Fate = Extract<Answer<'query-write-file'>, { outcome: 'succeeded' }>['body']

/** What became of a write. Only `written` and `unknown` may have changed the file; a reason is words for a person. */
export type Written =
  | Readonly<{ kind: 'written'; version: string; overwritten: string | null }>
  | Readonly<{ kind: 'conflict' | 'absent' | 'denied' }>
  | Readonly<{ kind: 'unknown' }>
  | Readonly<{ kind: 'refused' | 'unavailable'; reason: string }>

export type WriteFate =
  | Written
  | Readonly<{ kind: 'never-seen' }>
  | Readonly<{ kind: 'forgotten' | 'no-word' }>

export interface FileWrites {
  readonly names: SaveNames
  /** Writes the content over the version it was made from, or, over null, where there is no file yet. */
  put(file: FileAt, id: string, content: FileContent, over: string | null): Promise<Written>
  /** From then on a write that did not come yet is not taken in any more. */
  fate(at: WatchedInstance, id: string): Promise<WriteFate>
  merge(at: WatchedInstance, asked: MergeRequest): Promise<MergeAnswer>
}

/** What fits in one request, as text, with room for what goes with it. */
export const WHOLE_BYTES = 700 * 1024
export const PART_BYTES = 512 * 1024
const DELIVERIES = 3
const UNKNOWN = { kind: 'unknown' } as const

const refused = (reason: string) => ({ kind: 'refused', reason }) as const
const unavailable = (reason: string) => ({ kind: 'unavailable', reason }) as const

type NotDone = Exclude<
  Answer<keyof Client>,
  { outcome: 'succeeded' | 'conflict' | 'limited' | 'not-committed' | 'unsupported' }
>

/** An answer by which nothing was done, or by which nobody knows. */
function notDone(answer: NotDone): Exclude<Written, { kind: 'written' }> {
  switch (answer.outcome) {
    case 'denied':
      return { kind: 'denied' }
    case 'invalid':
      return refused(writeRefusal(answer.body.reason))
    case 'not-found':
      return answer.body.what === 'path'
        ? { kind: 'absent' }
        : unavailable(unusable(answer.body.reason))
    case 'protocol-rejected':
      return refused(readRefusal(answer.outcome))
    case 'basis-unavailable':
    case 'unavailable':
      return unavailable(readRefusal(answer.outcome))
    default:
      return UNKNOWN
  }
}

const FULL = {
  disk: refused('磁盘满了'),
  overwritten: refused('服务用来留住被盖掉内容的地方满了，留不住就不写'),
} as const

function endOf(end: Extract<Fate, { kind: 'ended' }>['end']): WriteFate {
  switch (end.kind) {
    case 'written':
      return end.version === null ? { kind: 'forgotten' } : { ...end, version: end.version }
    case 'refused':
      return refused(writeRefusal(end.reason))
    case 'full':
      return FULL[end.what]
    case 'unavailable':
      return unavailable(readRefusal('basis-unavailable'))
    case 'instance-unavailable':
      return unavailable(unusable(end.reason))
    // Whoever made it does not know what became of it, so the file has to tell.
    case 'unknown':
      return { kind: 'forgotten' }
    case 'conflict':
    case 'absent':
      return { kind: end.kind }
  }
}

type Parts = Readonly<{ of: Role; bytes: Uint8Array }>

const partsOf = (bytes: Uint8Array): readonly Uint8Array[] =>
  Array.from({ length: Math.ceil(bytes.byteLength / PART_BYTES) }, (_, index) =>
    bytes.slice(index * PART_BYTES, (index + 1) * PART_BYTES),
  )

const BY = { left: 'draft', right: 'now', both: 'both' } as const
const linesOf = (text: string): readonly string[] => (text === '' ? [] : text.split(/(?<=\n)/u))

type Changed = Readonly<{
  base: LineSpan
  left: LineSpan
  right: LineSpan
  by: keyof typeof BY
}>
const placeOf = ({ base, left, right }: Omit<Changed, 'by'>) => ({ base, draft: left, now: right })
const changeOf = (change: Changed) => ({ ...placeOf(change), by: BY[change.by] })

/** The contents put together: the service tells which side each place is from, not the whole text again. */
function assembled(
  { base, draft, now }: Readonly<Record<keyof MergeRequest, string>>,
  changes: readonly Changed[],
): string {
  const [known, mine, theirs] = [linesOf(base), linesOf(draft), linesOf(now)]
  const parts: (readonly string[])[] = []
  let at = 0
  for (const { base: place, left, right, by } of changes) {
    const [side, from] = by === 'right' ? [theirs, right] : [mine, left]
    parts.push(known.slice(at, place.start), side.slice(from.start, from.start + from.count))
    at = place.start + place.count
  }
  return [...parts, known.slice(at)].flat().join('')
}

export function fileWrites(client: Client, names: SaveNames): FileWrites {
  async function sendPart(
    at: WatchedInstance,
    id: string,
    { of, bytes, index }: Parts & Readonly<{ index: number }>,
  ): Promise<Exclude<Written, { kind: 'written' }> | null> {
    const version = await digestOf(bytes)
    const body = { ...at, operation: writeNameOf(id), of, index, version, bytes }
    for (let delivery = 1; ; delivery += 1) {
      const answer = await client['send-file-part'](body)
      switch (answer.outcome) {
        case 'succeeded':
          return null
        case 'limited':
          return unavailable('服务正在收别的大文件，稍后再存')
        case 'conflict':
          return UNKNOWN
        default: {
          const failed = notDone(answer)
          if (failed.kind !== 'unknown') return failed
          if (delivery === DELIVERIES) return unavailable(readRefusal('unavailable'))
        }
      }
    }
  }

  /** The contents as a request carries them: the long ones by their parts, which are sent before it. */
  async function given<const R extends Role>(
    contents: Readonly<Record<R, Uint8Array>>,
  ): Promise<Readonly<{ bodies: Record<R, Given>; parts: readonly Parts[] }>> {
    const all = Object.entries(contents) as [R, Uint8Array][]
    const isLong = all.reduce((sum, [, { byteLength }]) => sum + byteLength, 0) > WHOLE_BYTES
    const parts: Parts[] = []
    const bodies: [R, Given][] = []
    for (const [of, bytes] of all)
      if (!isLong || bytes.byteLength <= WHOLE_BYTES / 3)
        bodies.push([of, { kind: 'whole', bytes }])
      else {
        const count = partsOf(bytes).length
        parts.push({ of, bytes })
        bodies.push([of, { kind: 'parts', count, version: await digestOf(bytes) }])
      }
    return { bodies: Object.fromEntries(bodies) as Record<R, Given>, parts }
  }

  type Wanted = Readonly<{ of: Role; missing: readonly number[] | 'all' }>
  async function send(at: WatchedInstance, id: string, all: readonly Parts[], wanted?: Wanted) {
    for (const { of, bytes } of all) {
      if (wanted !== undefined && wanted.of !== of) continue
      for (const [index, part] of partsOf(bytes).entries()) {
        if (Array.isArray(wanted?.missing) && !wanted.missing.includes(index)) continue
        const failed = await sendPart(at, id, { of, bytes: part, index })
        if (failed !== null) return failed
      }
    }
    return null
  }

  const wantedOf = (
    body:
      | Readonly<{ why: 'parts-missing'; of: Role; missing: readonly number[] }>
      | Readonly<{ why: 'parts-unseen'; of: Role }>,
  ): Wanted => ({ of: body.of, missing: body.why === 'parts-missing' ? body.missing : 'all' })

  /** Asks with the parts sent before, and sends again those that did not come through. */
  async function withParts<A, B>(
    { at, id, parts }: Readonly<{ at: WatchedInstance; id: string; parts: readonly Parts[] }>,
    ask: () => Promise<A>,
    read: (
      answer: A,
    ) => Readonly<{ kind: 'answer'; answer: B }> | (Readonly<{ kind: 'wanted' }> & Wanted),
  ): Promise<B | Exclude<Written, { kind: 'written' }>> {
    let failed = await send(at, id, parts)
    for (let delivery = 1; failed === null; delivery += 1) {
      const answer = read(await ask())
      if (answer.kind === 'answer') return answer.answer
      if (delivery === DELIVERIES) return unavailable('没有交全，再存一次')
      failed = await send(at, id, parts, answer)
    }
    return failed
  }

  async function put(
    { at, path }: FileAt,
    id: string,
    content: FileContent,
    over: string | null,
  ): Promise<Written> {
    const { bodies, parts } = await given({ content: bytesOf(content) })
    const write = { kind: 'put', content: bodies.content, over } as const
    const body = { ...at, path, operation: writeNameOf(id), write }
    return withParts<Answer<'write-file'>, Written>(
      { at, id, parts },
      () => client['write-file'](body),
      answer => {
        const said = (written: Written) => ({ kind: 'answer', answer: written }) as const
        switch (answer.outcome) {
          case 'succeeded': {
            const { version, overwritten } = answer.body
            return said(version === null ? UNKNOWN : { kind: 'written', version, overwritten })
          }
          case 'conflict':
            return said({ kind: 'conflict' })
          case 'limited':
            return said(FULL[answer.body.what])
          case 'not-committed':
            if (answer.body.why === 'asked-before') return said(UNKNOWN)
            if (answer.body.why !== 'forgotten') return { kind: 'wanted', ...wantedOf(answer.body) }
            names.forgot(answer.body.afterMs)
            return said(unavailable('服务刚重新开始，这一次没有写，再存一次'))
          default:
            return said(notDone(answer))
        }
      },
    )
  }

  async function fate(at: WatchedInstance, id: string): Promise<WriteFate> {
    const answer = await client['query-write-file']({ ...at, operation: writeNameOf(id) })
    if (answer.outcome !== 'succeeded') return { kind: 'no-word' }
    const { body } = answer
    if (body.kind === 'ended') return endOf(body.end)
    if (body.kind === 'never-seen') return body
    names.forgot(body.afterMs)
    return { kind: 'forgotten' }
  }

  async function merge(at: WatchedInstance, asked: MergeRequest): Promise<MergeAnswer> {
    const { base, draft, now } = asked
    if (typeof base !== 'string' || typeof draft !== 'string' || typeof now !== 'string')
      return { kind: 'unmerged', reason: '不是文字' }
    const id = names.next()
    const { bodies, parts } = await given({
      base: bytesOf(base),
      left: bytesOf(draft),
      right: bytesOf(now),
    })
    const body = { ...at, operation: writeNameOf(id), ...bodies }
    const answer = await withParts<Answer<'merge-files'>, Answer<'merge-files'>>(
      { at, id, parts },
      () => client['merge-files'](body),
      each =>
        each.outcome === 'not-committed'
          ? { kind: 'wanted', ...wantedOf(each.body) }
          : { kind: 'answer', answer: each },
    )
    if (!('outcome' in answer) || answer.outcome !== 'succeeded')
      return { kind: 'unmerged', reason: '服务没有合成' }
    if (answer.body.kind === 'not-lines') return { kind: 'unmerged', reason: '不能按行合' }
    const changes = answer.body.changes.map(changeOf)
    if (answer.body.kind === 'overlapping')
      return { kind: 'overlapping', overlaps: answer.body.overlaps.map(placeOf), changes }
    const content = assembled({ base, draft, now }, answer.body.changes)
    return (await digestOf(bytesOf(content))) === answer.body.version
      ? { kind: 'merged', content, changes }
      : { kind: 'unmerged', reason: '拼出来的和服务合的对不上' }
  }

  return {
    names,
    put: (...asked) => put(...asked).catch(() => UNKNOWN),
    fate: (...asked) => fate(...asked).catch(() => ({ kind: 'no-word' })),
    merge,
  }
}
