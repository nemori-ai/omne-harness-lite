import {
  isLoopData,
  type AcceptedInput,
  type AgentExecutionId,
  type AgentJournalEntry,
  type Failure,
  type InputProvenance,
  type Reply,
  type SourceReachAnswer,
} from '@omne-harness/agent-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  judgeSourceReach,
  type InputSourceName,
  type WorkSnapshot,
} from '@omne-harness/session-contract'

export type ReachQuestion = Readonly<{
  execution: AgentExecutionId
  sources: readonly string[]
  /** The entries of the execution past a position, the closed ones read back; null when one does not read. */
  entriesAfter(position: number): readonly AgentJournalEntry[] | null
}>

/** What the journal asks of Session's log: where its inputs came from, and whether named sources can still bring one. */
export type JournalSessionReads = Readonly<{
  provenance(inputs: readonly AcceptedInput[]): Reply<readonly (InputProvenance | null)[]>
  reach(question: ReachQuestion): Reply<SourceReachAnswer>
}>

/** Session's log could not answer: the fact it is asked for is not readable now. */
export const unreadable = (diagnostic: string): Failure => ({
  kind: 'unavailable',
  owner: 'session-log',
  diagnostic,
})

/** What an input was admitted by: the source, and what its producer said of it when it said anything. */
export type Admitted = Readonly<{ source: string; said?: unknown }>

/** Each input with its source; a background outcome also names the call and how it ended; what a producer said comes as live for a live call, as said for the rest. */
export function provenanceOf(
  inputs: readonly AcceptedInput[],
  admitted: ReadonlyMap<string, Admitted>,
  work: Pick<WorkSnapshot, 'backgroundCalls' | 'takenBack' | 'ridingInputs'>,
  live: readonly string[],
  compaction?: string,
): Outcome<readonly (InputProvenance | null)[], Failure> {
  const { backgroundCalls: calls, takenBack = [], ridingInputs: riding = [] } = work
  const provenance: (InputProvenance | null)[] = []
  for (const { id } of inputs) {
    if (takenBack.some(input => input === String(id))) {
      provenance.push(null)
      continue
    }
    const found = admitted.get(String(id))
    if (found === undefined) return fail(unreadable(`no admission names the source of ${id}`))
    const { source, said } = found
    const call = calls?.find(item => item.input === String(id))
    const told = {
      source,
      ...(call?.ended === undefined
        ? {}
        : { background: { call: call.producer.call, ended: call.ended } }),
      ...(riding.some(input => input === String(id)) ? { rides: true as const } : {}),
    }
    if (said === undefined) {
      const asks = source === compaction ? { asks: 'compaction' as const } : {}
      provenance.push({ ...told, ...asks })
      continue
    }
    const of = live.includes(source) ? 'live' : 'said'
    if (!isLoopData(said)) {
      const who = of === 'live' ? 'the call' : 'the producer'
      return fail(unreadable(`what ${who} said of ${id} is not data`))
    }
    provenance.push({ ...told, [of]: said })
  }
  return succeed(provenance)
}

type Producer = 'tool' | 'model'
const CHANNEL = { tool: 'tool-received', model: 'model-received' } as const

// Agent may be done with an entry, and close it, before Session consumed it: only the position tells.
function through(
  snapshot: WorkSnapshot,
  { execution, entriesAfter }: ReachQuestion,
  producer: Producer,
): string | null {
  const consumed = snapshot.entriesProgress?.find(
    item => item.execution === String(execution) && item.channel === CHANNEL[producer],
  )
  const from = Number(consumed?.position ?? 0)
  const last = entriesAfter(from)?.findLastIndex(
    entry => entry.kind === 'received' && entry.delivery.producer === producer,
  )
  return last === undefined ? null : String(last < 0 ? 0 : from + last + 1)
}

export function reachOf(
  snapshot: WorkSnapshot | null,
  question: ReachQuestion,
  sources: Readonly<{ background: InputSourceName; live: readonly InputSourceName[] }>,
): Outcome<SourceReachAnswer, Failure> {
  if (snapshot === null) return fail(unreadable('the session holds no work state'))
  const named = (source: InputSourceName) => question.sources.includes(source)
  const tool = named(sources.background) ? through(snapshot, question, 'tool') : '0'
  const model = sources.live.some(named) ? through(snapshot, question, 'model') : '0'
  if (tool === null || model === null)
    return fail(unreadable('an entry of the execution is not readable'))
  const judged = judgeSourceReach({
    snapshot,
    execution: String(question.execution),
    toolEntriesThrough: tool,
    modelEntriesThrough: model,
    named: question.sources,
    ...sources,
  })
  return judged === 'not-interpreted'
    ? fail(unreadable('Session has not consumed every entry delivered to the execution'))
    : succeed(judged)
}
