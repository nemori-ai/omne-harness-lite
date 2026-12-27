import type { SourceRead } from '@omne-harness/file-view-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type {
  WorkspaceFileEntryBody,
  WorkspaceFileHitBody,
  WorkspaceFileLookBody,
  WorkspaceProtocol,
} from '@omne-harness/workspace-protocol'
import type { WatchedInstance } from './file-watch.ts'
import { readRefusal, reasonWords } from './words.ts'

type Client = Pick<
  ClientOf<WorkspaceProtocol>,
  'list-files' | 'look-at-file' | 'seek-file' | 'read-file' | 'read-overwritten' | 'find-files'
>
type Answer = Awaited<ReturnType<Client[keyof Client]>>
type FindAsked = Parameters<Client['find-files']>[0]

export type FileAt = Readonly<{ at: WatchedInstance; path: string }>
export type FilePattern = FindAsked['pattern']
export type FilePosition = NonNullable<FindAsked['after']>
export type Skipped = Readonly<{ why: string; count: number }>

/** What a read was answered. `gone`: there is nothing at the path. A reason is words for a person. */
export type Answered<T> =
  | Readonly<{ kind: 'read'; value: T }>
  | Readonly<{ kind: 'gone' }>
  | Readonly<{ kind: 'not-read'; reason: string }>

export type ListedPage = Readonly<{
  entries: readonly WorkspaceFileEntryBody[]
  next: string | null
}>
export type ReadPart = Readonly<{ version: string; bytes: number; part: Uint8Array }>
export type FoundPage = Readonly<{
  hits: readonly WorkspaceFileHitBody[]
  skipped: readonly Skipped[]
  next: FilePosition | null
}>

/** Where a file is now; null when it was found nowhere, which is sure when everywhere was looked. */
export type Sought = Readonly<{ path: string | null; isWhole: boolean }>

export type FindInFiles = Readonly<{
  pattern: FilePattern
  /** What is ignored is looked through too. */
  everything: boolean
  after: FilePosition | null
  limit: number
}>

export interface FileReads {
  list(file: FileAt, after: string | null): Promise<Answered<ListedPage>>
  look(file: FileAt): Promise<Answered<WorkspaceFileLookBody>>
  seek(file: FileAt, mark: string): Promise<Answered<Sought>>
  read(file: FileAt, from: number, limit: number): Promise<Answered<ReadPart>>
  /** What a write put aside, by its name. */
  overwritten(
    at: WatchedInstance,
    name: string,
    from: number,
    limit: number,
  ): Promise<Answered<ReadPart>>
  find(file: FileAt, asked: FindInFiles, signal: AbortSignal): Promise<Answered<FoundPage>>
}

/** The same said to whoever shows files. */
export const unreadable = (
  read: Extract<SourceRead, { kind: 'read' }> | Exclude<Answered<never>, { kind: 'read' }>,
): SourceRead => (read.kind === 'not-read' ? { kind: 'unreadable', reason: read.reason } : read)

function refused(
  answer: Exclude<Answer, { outcome: 'succeeded' }>,
): Exclude<Answered<never>, { kind: 'read' }> {
  if (answer.outcome === 'not-found')
    return answer.body.what === 'path'
      ? { kind: 'gone' }
      : { kind: 'not-read', reason: reasonWords(answer.body.reason) }
  return answer.outcome === 'invalid'
    ? { kind: 'not-read', reason: reasonWords(answer.body.reason) }
    : { kind: 'not-read', reason: readRefusal(answer.outcome) }
}

/** The client answers what went wrong; were it to throw, nothing was read either. */
const settled = <T>(answered: Promise<Answered<T>>): Promise<Answered<T>> =>
  answered.catch(() => ({ kind: 'not-read', reason: readRefusal('unavailable') }))

const bodyOf = ({ at, path }: FileAt) => ({ ...at, path })

export const fileReads = (client: Client): FileReads => ({
  list: (file, after) => settled(list(client, file, after)),
  look: file => settled(look(client, file)),
  seek: (file, mark) => settled(seek(client, file, mark)),
  read: (file, from, limit) => settled(read(client, file, from, limit)),
  overwritten: (at, name, from, limit) => settled(overwritten(client, at, name, from, limit)),
  find: (file, asked, signal) => settled(find(client, file, asked, signal)),
})

async function list(
  client: Client,
  file: FileAt,
  after: string | null,
): Promise<Answered<ListedPage>> {
  const answer = await client['list-files']({ ...bodyOf(file), ...(after !== null && { after }) })
  return answer.outcome === 'succeeded' ? { kind: 'read', value: answer.body } : refused(answer)
}

async function look(client: Client, file: FileAt): Promise<Answered<WorkspaceFileLookBody>> {
  const answer = await client['look-at-file'](bodyOf(file))
  return answer.outcome === 'succeeded' ? { kind: 'read', value: answer.body } : refused(answer)
}

async function seek(client: Client, file: FileAt, mark: string): Promise<Answered<Sought>> {
  const answer = await client['seek-file']({ ...bodyOf(file), mark })
  return answer.outcome === 'succeeded' ? { kind: 'read', value: answer.body } : refused(answer)
}

async function overwritten(
  client: Client,
  at: WatchedInstance,
  name: string,
  from: number,
  limit: number,
): Promise<Answered<ReadPart>> {
  const answer = await client['read-overwritten']({ ...at, overwritten: name, from, limit })
  return answer.outcome === 'succeeded' ? { kind: 'read', value: answer.body } : refused(answer)
}

async function read(
  client: Client,
  file: FileAt,
  from: number,
  limit: number,
): Promise<Answered<ReadPart>> {
  const answer = await client['read-file']({ ...bodyOf(file), from, limit })
  return answer.outcome === 'succeeded' ? { kind: 'read', value: answer.body } : refused(answer)
}

async function find(
  client: Client,
  file: FileAt,
  { after, ...asked }: FindInFiles,
  signal: AbortSignal,
): Promise<Answered<FoundPage>> {
  const answer = await client['find-files'](
    { ...bodyOf(file), ...asked, ignoreCase: true, ...(after !== null && { after }) },
    { signal },
  )
  if (answer.outcome !== 'succeeded') return refused(answer)
  const { hits, skipped, end } = answer.body
  return { kind: 'read', value: { hits, skipped, next: end.kind === 'more' ? end.after : null } }
}
