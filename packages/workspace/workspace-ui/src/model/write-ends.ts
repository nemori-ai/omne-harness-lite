import type { ClientOf } from '@omne-harness/sdk/core'
import type { WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import { noRoomWords, readRefusal, unusable, writeRefusal } from './words.ts'

type Client = Pick<
  ClientOf<WorkspaceProtocol>,
  'write-file' | 'query-write-file' | 'send-file-part' | 'merge-files'
>
type Answer = Awaited<ReturnType<Client[keyof Client]>>
type Fate = Extract<
  Awaited<ReturnType<Client['query-write-file']>>,
  { outcome: 'succeeded' }
>['body']

/** What became of a write. Only `written` and `unknown` may have changed the file; a reason is words for a person. */
export type Written =
  | Readonly<{
      kind: 'written'
      version: string
      overwritten: string | null
      leftover: string | null
    }>
  /** `version`: of the file that stands there; null when what stands there is none. */
  | Readonly<{ kind: 'conflict'; version: string | null; overwritten: string | null }>
  | Readonly<{ kind: 'absent' | 'denied' }>
  | Readonly<{ kind: 'unknown' }>
  | Readonly<{ kind: 'refused' | 'unavailable'; reason: string }>

/** The service takes no such name: what `names` gives from then on it does. */
export type NameRefused = Readonly<{ kind: 'name-refused' }>

export type WriteFate =
  | Written
  | Readonly<{ kind: 'never-seen' }>
  | Readonly<{ kind: 'forgotten'; overwritten?: string | null; leftover?: string | null }>
  | Readonly<{ kind: 'no-word' }>

export type NotWritten = Exclude<Written, { kind: 'written' }>

const refused = (reason: string) => ({ kind: 'refused', reason }) as const
export const unavailable = (reason: string) => ({ kind: 'unavailable', reason }) as const
export const UNKNOWN = { kind: 'unknown' } as const
export const NAME_REFUSED = { kind: 'name-refused' } as const

type NotDone = Exclude<
  Answer,
  { outcome: 'succeeded' | 'conflict' | 'limited' | 'not-committed' | 'unsupported' }
>

export function notDone(answer: NotDone): NotWritten {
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

type NoRoom = Extract<Extract<Fate, { kind: 'ended' }>['end'], { kind: 'full' }>['room']

export const noRoom = (room: NoRoom) => refused(noRoomWords(room))

export function endOf(end: Extract<Fate, { kind: 'ended' }>['end']): WriteFate {
  switch (end.kind) {
    case 'written':
      return end.version === null ? { kind: 'forgotten' } : { ...end, version: end.version }
    case 'refused':
      return refused(writeRefusal(end.reason))
    case 'full':
      return noRoom(end.room)
    case 'unavailable':
      return unavailable(readRefusal('basis-unavailable'))
    case 'instance-unavailable':
      return unavailable(unusable(end.reason))
    // Whoever made it does not know what became of it, so the file has to tell.
    case 'unknown':
      return { kind: 'forgotten', overwritten: end.overwritten, leftover: end.leftover }
    case 'conflict':
      return { kind: 'conflict', version: end.present, overwritten: end.overwritten }
    case 'absent':
      return { kind: 'absent' }
  }
}
