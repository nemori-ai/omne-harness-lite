import type { InputSourceName } from './input-sources.ts'
import type { WorkSnapshot } from './values.ts'

/** Whether a `take` that waits on named sources can still be answered (SE-46); not-interpreted: ask again once Session reads on. */
export type SourceReach = 'unreachable' | 'waiting' | 'not-interpreted'

export type SourceReachQuestion = Readonly<{
  snapshot: Pick<
    WorkSnapshot,
    'entriesProgress' | 'pending' | 'backgroundPlaceholders' | 'backgroundCalls'
  >
  execution: string
  /** How many entries Tool delivered to the execution ('0' for none); past what Session consumed, one may hold a placeholder. */
  toolEntriesThrough: string
  named: readonly string[]
  /** The source of the inputs Session makes of background outcomes: the only one it can tell will bring no more. */
  background: InputSourceName
}>

function consumedThrough(snapshot: SourceReachQuestion['snapshot'], execution: string): bigint {
  const saved = snapshot.entriesProgress?.find(
    item => item.execution === execution && item.channel === 'tool-received',
  )
  return saved === undefined ? 0n : BigInt(saved.position)
}

export function judgeSourceReach(question: SourceReachQuestion): SourceReach {
  const { snapshot, execution, toolEntriesThrough: through, named, background } = question
  if (named.some(name => name !== background)) return 'waiting'
  if (BigInt(through) > consumedThrough(snapshot, execution)) return 'not-interpreted'
  if ((snapshot.backgroundPlaceholders ?? []).length > 0) return 'waiting'
  const pending = new Set(snapshot.pending)
  const untaken = (snapshot.backgroundCalls ?? []).some(
    call => call.input !== undefined && pending.has(call.input),
  )
  return untaken ? 'waiting' : 'unreachable'
}
