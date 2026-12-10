import type { InputSourceName } from './input-sources.ts'
import { isLiveCallOf, isLiveInput } from './live-heard.ts'
import type { SessionEntriesChannel } from './interpretation-values.ts'
import type { WorkSnapshot } from './values.ts'

/** Whether a `take` that waits on named sources can still be answered (SE-46); not-interpreted: ask again once Session reads on. */
export type SourceReach = 'unreachable' | 'waiting' | 'not-interpreted'

export type SourceReachQuestion = Readonly<{
  snapshot: Pick<
    WorkSnapshot,
    | 'entriesProgress'
    | 'pending'
    | 'backgroundPlaceholders'
    | 'backgroundCalls'
    | 'callRegistrations'
    | 'consumptions'
  >
  execution: string
  /** How many entries Tool delivered to the execution ('0' for none); past what Session consumed, one may hold a placeholder. */
  toolEntriesThrough: string
  /** How many entries Model delivered to the execution; past what Session consumed, one may hold a live call's input. */
  modelEntriesThrough: string
  named: readonly string[]
  /** The sources Session makes inputs of and can tell will bring no more; live: those registered now. */
  background: InputSourceName
  live: readonly InputSourceName[]
}>

function consumedThrough(
  snapshot: SourceReachQuestion['snapshot'],
  execution: string,
  channel: SessionEntriesChannel,
): bigint {
  const saved = snapshot.entriesProgress?.find(
    item => item.execution === execution && item.channel === channel,
  )
  return saved === undefined ? 0n : BigInt(saved.position)
}

function backgroundReach(question: SourceReachQuestion): SourceReach {
  const { snapshot, execution, toolEntriesThrough: through } = question
  if (BigInt(through) > consumedThrough(snapshot, execution, 'tool-received'))
    return 'not-interpreted'
  if ((snapshot.backgroundPlaceholders ?? []).length > 0) return 'waiting'
  const pending = new Set(snapshot.pending)
  const untaken = (snapshot.backgroundCalls ?? []).some(
    call => call.input !== undefined && pending.has(call.input),
  )
  return untaken ? 'waiting' : 'unreachable'
}

function liveReach(question: SourceReachQuestion): SourceReach {
  const { snapshot, execution, modelEntriesThrough: through } = question
  if (BigInt(through) > consumedThrough(snapshot, execution, 'model-received'))
    return 'not-interpreted'
  const delivered = new Set(
    snapshot.consumptions.filter(item => item.delivered !== undefined).map(item => item.id),
  )
  const open = (snapshot.callRegistrations ?? []).some(
    record => isLiveCallOf(record, execution) && !delivered.has(record.consumption),
  )
  return open || snapshot.pending.some(isLiveInput) ? 'waiting' : 'unreachable'
}

export function judgeSourceReach(question: SourceReachQuestion): SourceReach {
  const { named, background, live } = question
  if (named.some(name => name !== background && !live.includes(name as InputSourceName)))
    return 'waiting'
  const parts = [
    ...(named.includes(background) ? [backgroundReach(question)] : []),
    ...(live.some(name => named.includes(name)) ? [liveReach(question)] : []),
  ]
  if (parts.includes('waiting')) return 'waiting'
  return parts.includes('not-interpreted') ? 'not-interpreted' : 'unreachable'
}
