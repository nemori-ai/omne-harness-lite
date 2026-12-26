import type { ClientOf } from '@omne-harness/sdk/core'
import type { WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import type { FileAt } from './file-reads.ts'
import type { WatchedInstance } from './file-watch.ts'
import { writeNameOf, type SaveNames } from './save-names.ts'
import { noRoomWords, readRefusal, unusable } from './words.ts'

type Client = Pick<ClientOf<WorkspaceProtocol>, 'write-file' | 'query-write-file'>
export type TreeWrite = Exclude<Parameters<Client['write-file']>[0]['write'], { kind: 'put' }>
export type Seen = Extract<TreeWrite, { kind: 'move' }>['seen']

/** What became of a change to the tree. Only after `done` and `unknown` can it be another. */
export type TreeEnd =
  | Readonly<{ kind: 'done' }>
  | Readonly<{ kind: 'absent' | 'denied' | 'never-seen' }>
  /** `path`: where something else is than was seen, or something at all where nothing should be. */
  | Readonly<{ kind: 'conflict'; path: string }>
  | Readonly<{ kind: 'refused'; reason: string }>
  /** `why` is words for a person. */
  | Readonly<{ kind: 'unavailable'; why: string }>
  /** `id`: by which it can be asked for again; null when nobody will ever know. */
  | Readonly<{ kind: 'unknown'; id: string | null }>

export interface TreeWrites {
  /** Whether the service can do it at all: an older one cannot. */
  isOffered(): boolean
  /** Sent once. When its answer is lost, what became of it is asked, and it is not sent again. */
  change(file: FileAt, write: TreeWrite): Promise<TreeEnd>
  outcomeOf(at: WatchedInstance, id: string): Promise<TreeEnd>
}

/** So often in a row, though each name was given by what the service said of the one before, another will not do either. */
const MOST_REFUSED = 3
const NOBODY_KNOWS: TreeEnd = { kind: 'unknown', id: null }
const NOT_TAKEN = {
  ahead: { kind: 'unavailable', why: '这台设备的时间和服务的对不上' },
  forgotten: { kind: 'unavailable', why: '服务这时接不下，稍后再试' },
} as const

type Answer = Awaited<ReturnType<Client['write-file']>>
type Fate = Extract<
  Awaited<ReturnType<Client['query-write-file']>>,
  { outcome: 'succeeded' }
>['body']

function endOf(end: Extract<Fate, { kind: 'ended' }>['end']): TreeEnd {
  switch (end.kind) {
    case 'written':
      return { kind: 'done' }
    case 'conflict':
      return { kind: 'conflict', path: end.path }
    case 'full':
      return { kind: 'unavailable', why: noRoomWords(end.room) }
    case 'unavailable':
      return { kind: 'unavailable', why: readRefusal('basis-unavailable') }
    case 'instance-unavailable':
      return { kind: 'unavailable', why: unusable(end.reason) }
    case 'unknown':
      return NOBODY_KNOWS
    case 'refused':
      return end
    case 'absent':
      return { kind: 'absent' }
  }
}

/** Null when no answer says what became of it. */
function answered(answer: Exclude<Answer, { outcome: 'not-committed' }>): TreeEnd | null {
  switch (answer.outcome) {
    case 'succeeded':
      return { kind: 'done' }
    case 'conflict':
      return { kind: 'conflict', path: answer.body.path }
    case 'limited':
      return { kind: 'unavailable', why: noRoomWords(answer.body) }
    case 'invalid':
      return { kind: 'refused', reason: answer.body.reason }
    case 'not-found':
      return answer.body.what === 'path'
        ? { kind: 'absent' }
        : { kind: 'unavailable', why: unusable(answer.body.reason) }
    case 'denied':
      return { kind: 'denied' }
    case 'basis-unavailable':
    case 'unavailable':
    case 'protocol-rejected':
      return { kind: 'unavailable', why: readRefusal(answer.outcome) }
    default:
      return null
  }
}

export function treeWrites(client: Client, names: SaveNames, isOffered: () => boolean): TreeWrites {
  async function outcomeOf(at: WatchedInstance, id: string): Promise<TreeEnd> {
    const asked = { ...at, operation: writeNameOf(id) }
    const answer = await client['query-write-file'](asked).catch(() => null)
    if (answer?.outcome !== 'succeeded') return { kind: 'unknown', id }
    const { body } = answer
    if (body.kind === 'ended') return endOf(body.end)
    if (body.kind === 'never-seen') return body
    names.forgot(body.afterMs)
    return NOBODY_KNOWS
  }

  async function change({ at, path }: FileAt, write: TreeWrite, tries = 1): Promise<TreeEnd> {
    const id = names.next()
    const asked = { ...at, path, operation: writeNameOf(id), write }
    const answer = await client['write-file'](asked).catch(() => null)
    if (answer === null) return outcomeOf(at, id)
    if (answer.outcome !== 'not-committed') return answered(answer) ?? outcomeOf(at, id)
    const { body } = answer
    if (body.why === 'ahead') names.ahead(body.nowMs)
    else if (body.why === 'forgotten') names.forgot(body.afterMs)
    else return outcomeOf(at, id)
    return tries < MOST_REFUSED ? change({ at, path }, write, tries + 1) : NOT_TAKEN[body.why]
  }

  return { isOffered, change: (file, write) => change(file, write), outcomeOf }
}
