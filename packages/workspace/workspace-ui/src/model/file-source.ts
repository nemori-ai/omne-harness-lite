import { extensionOf, kindOf } from '@omne-harness/file-kind'
import type {
  FileRange,
  FileSource,
  SourceFacts,
  SourceNews,
  SourceRead,
} from '@omne-harness/file-view-contract'
import type { FileAt, FileReads, ReadPart } from './file-reads.ts'
import { oneAtATime } from './one-at-a-time.ts'
import type { WatchInstance } from './shared-watch.ts'

export const PART_BYTES = 512 * 1024

const READ_ONLY = { kind: 'read-only', reason: '工作区的文件在这里还只能看，不能改' } as const
const GONE = '这个文件已经不在了，看到的是它最后的样子。'

export type WorkspaceFile = Readonly<{
  reads: FileReads
  watch: WatchInstance
  file: FileAt
  name: string
  origin: string
  /** The beginning of the file as it was just read. */
  first: ReadPart
}> &
  Required<Pick<FileSource, 'openBeside'>>

type Seen = Readonly<{ version: string; bytes: number }>

/** A file of a workspace, to be seen as it is now: it is looked at again when the files may have changed. */
export function workspaceFileSource(given: WorkspaceFile): FileSource {
  const { reads, watch, file, name, origin, openBeside } = given
  const mediaType = kindOf(extensionOf(name))?.mediaType
  const listeners = new Set<(news: SourceNews) => void>()
  let first: ReadPart | null = given.first
  let seen: Seen = given.first
  let behind: string | null = null
  let lost: string | null = null
  let unread = false
  let stop: (() => void) | undefined

  const factsNow = (): SourceFacts => {
    const doubt = lost ?? behind
    return {
      name,
      origin,
      ...(mediaType !== undefined && { mediaType }),
      bytes: seen.bytes,
      version: seen.version,
      scriptsOpen: 'reading',
      access: READ_ONLY,
      ...(doubt !== null && { doubt }),
    }
  }
  let facts = factsNow()

  const tell = (again = false): void => {
    const now = factsNow()
    const same = now.version === facts.version && now.doubt === facts.doubt
    if (same && !again) return
    if (!same) facts = now
    for (const listener of listeners) listener({ kind: 'changed' })
  }
  const adopt = ({ version, bytes }: Seen): void => {
    if (version !== seen.version) first = null
    seen = { version, bytes }
    lost = null
    const again = unread
    unread = false
    tell(again)
  }
  const lookAgain = oneAtATime(async () => {
    const answer = await reads.read(file, 0, 1)
    if (answer.kind === 'read') return adopt(answer.value)
    lost = answer.kind === 'gone' ? GONE : `现在读不到这个文件：${answer.reason}。`
    tell()
  })

  const readRange = async ({ from, to }: FileRange): Promise<SourceRead> => {
    const { version } = facts
    const parts: Uint8Array[] = []
    for (let at = from; at < to;) {
      const limit = Math.min(PART_BYTES, to - at)
      const answer =
        at === 0 && first !== null && first.part.byteLength >= limit
          ? ({ kind: 'read', value: { ...first, part: first.part.subarray(0, limit) } } as const)
          : await reads.read(file, at, limit)
      if (answer.kind !== 'read') {
        unread = true
        return answer.kind === 'gone' ? answer : { kind: 'unreadable', reason: answer.reason }
      }
      if (answer.value.version !== version || answer.value.part.byteLength === 0) {
        adopt(answer.value)
        return { kind: 'changed' }
      }
      parts.push(answer.value.part)
      at += answer.value.part.byteLength
    }
    return { kind: 'read', bytes: joined(parts) }
  }

  return {
    identity: JSON.stringify(['workspace', file.at.workspace, file.at.instance, file.path]),
    facts: () => facts,
    read: (range = { from: 0, to: facts.bytes }) =>
      readRange({ from: range.from, to: Math.min(range.to, facts.bytes) }),
    watch(listener) {
      listeners.add(listener)
      if (stop === undefined) {
        stop = watch(file.at, {
          heard: lookAgain,
          behind: why => {
            behind = why
            tell()
          },
        })
        lookAgain()
      }
      return () => {
        listeners.delete(listener)
        if (listeners.size > 0) return
        stop?.()
        stop = undefined
      }
    },
    openBeside,
  }
}

function joined(parts: readonly Uint8Array[]): Uint8Array {
  const [only] = parts
  if (parts.length === 1 && only !== undefined) return only
  const whole = new Uint8Array(parts.reduce((sum, part) => sum + part.byteLength, 0))
  let at = 0
  for (const part of parts) {
    whole.set(part, at)
    at += part.byteLength
  }
  return whole
}
