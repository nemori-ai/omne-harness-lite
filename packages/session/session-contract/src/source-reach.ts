import type { SessionHistoryReads } from './history-values.ts'
import type { InputSourceName } from './input-sources.ts'
import type { WorkSnapshot } from './values.ts'

/** Whether a `take` that waits on named sources can still be answered (SE-46); not-interpreted: ask again once Session reads on. */
export type SourceReach = 'unreachable' | 'waiting' | 'not-interpreted'

export type SourceReachQuestion = Readonly<{
  snapshot: Pick<WorkSnapshot, 'pending' | 'backgroundPlaceholders' | 'backgroundCalls'>
  history: Pick<SessionHistoryReads, 'uninterpreted'>
  execution: string
  named: readonly InputSourceName[]
  /** The source of the inputs Session makes of background outcomes: the only one it can tell will bring no more. */
  background: InputSourceName
}>

export function judgeSourceReach(question: SourceReachQuestion): SourceReach {
  const { snapshot, history, execution, named, background } = question
  if (named.some(name => name !== background)) return 'waiting'
  if (history.uninterpreted.some(call => call.execution === execution)) return 'not-interpreted'
  if ((snapshot.backgroundPlaceholders ?? []).length > 0) return 'waiting'
  const pending = new Set(snapshot.pending)
  const untaken = (snapshot.backgroundCalls ?? []).some(
    call => call.input !== undefined && pending.has(call.input),
  )
  return untaken ? 'waiting' : 'unreachable'
}
