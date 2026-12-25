import {
  bytesOf,
  digestOf,
  type FileContent,
  type MergeAnswer,
  type MergeRequest,
} from '@omne-harness/file-view-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import type { FileAt } from './file-reads.ts'
import type { WatchedInstance } from './file-watch.ts'
import { writeNameOf, type SaveNames } from './save-names.ts'
import { assembled, changeOf, placeOf } from './merged-lines.ts'
import { givenAs, wantedOf, withParts } from './sent-parts.ts'
import {
  endOf,
  noRoom,
  NAME_REFUSED,
  notDone,
  unavailable,
  UNKNOWN,
  type NameRefused,
  type WriteFate,
  type Written,
} from './write-ends.ts'

type Client = Pick<
  ClientOf<WorkspaceProtocol>,
  'write-file' | 'query-write-file' | 'send-file-part' | 'merge-files'
>
type Answer<K extends keyof Client> = Awaited<ReturnType<Client[K]>>

export interface FileWrites {
  readonly names: SaveNames
  /** Writes the content over the version it was made from, or, over null, where there is no file yet. */
  put(
    file: FileAt,
    id: string,
    content: FileContent,
    over: string | null,
  ): Promise<Written | NameRefused>
  /** From then on a write that did not come yet is not taken in any more. */
  fate(at: WatchedInstance, id: string): Promise<WriteFate>
  merge(at: WatchedInstance, asked: MergeRequest): Promise<MergeAnswer>
}

/** So often in a row, though each name was given by what the service said of the one before, another will not do either. */
const MOST_REFUSED = 3
const OTHER_CLOCK = unavailable('这台设备的时间和服务的对不上')
const NOT_TAKEN = unavailable('服务这时接不下，没有写，稍后再存')

export function fileWrites(client: Client, names: SaveNames): FileWrites {
  let refusedInARow = 0
  const nameRefused = (lasting: Written): Written | NameRefused => {
    refusedInARow += 1
    return refusedInARow < MOST_REFUSED ? NAME_REFUSED : lasting
  }
  async function put(
    { at, path }: FileAt,
    id: string,
    content: FileContent,
    over: string | null,
  ): Promise<Written | NameRefused> {
    const { bodies, parts } = await givenAs({ content: bytesOf(content) })
    const write = { kind: 'put', content: bodies.content, over } as const
    const body = { ...at, path, operation: writeNameOf(id), write }
    return withParts<Answer<'write-file'>, Written | NameRefused>(
      client,
      { at, id, parts },
      () => client['write-file'](body),
      answer => {
        const said = (written: Written | NameRefused) =>
          ({ kind: 'answer', answer: written }) as const
        const why = answer.outcome === 'not-committed' ? answer.body.why : null
        if (why !== 'ahead' && why !== 'forgotten') refusedInARow = 0
        switch (answer.outcome) {
          case 'succeeded': {
            const { version, overwritten, leftover } = answer.body
            return said(
              version === null ? UNKNOWN : { kind: 'written', version, overwritten, leftover },
            )
          }
          case 'conflict':
            return said({
              kind: 'conflict',
              version: answer.body.present,
              overwritten: answer.body.overwritten,
            })
          case 'limited':
            return said(noRoom(answer.body))
          case 'not-committed':
            switch (answer.body.why) {
              case 'asked-before':
                return said(UNKNOWN)
              case 'ahead':
                names.ahead(answer.body.nowMs)
                return said(nameRefused(OTHER_CLOCK))
              case 'forgotten':
                names.forgot(answer.body.afterMs)
                return said(nameRefused(NOT_TAKEN))
              default:
                return { kind: 'wanted', ...wantedOf(answer.body) }
            }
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
    const { bodies, parts } = await givenAs({
      base: bytesOf(base),
      left: bytesOf(draft),
      right: bytesOf(now),
    })
    const body = { ...at, operation: writeNameOf(id), ...bodies }
    const answer = await withParts<Answer<'merge-files'>, Answer<'merge-files'>>(
      client,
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
