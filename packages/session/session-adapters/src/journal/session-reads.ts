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
  /** The entries of the execution as the journal holds them: Session consumes those Tool delivered. */
  entries: readonly AgentJournalEntry[]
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
  work: Pick<WorkSnapshot, 'backgroundCalls' | 'takenBack'>,
  live: readonly string[],
  compaction?: string,
): Outcome<readonly (InputProvenance | null)[], Failure> {
  const { backgroundCalls: calls, takenBack = [] } = work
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
    const background =
      call?.ended === undefined
        ? {}
        : { background: { call: call.producer.call, ended: call.ended } }
    if (said === undefined) {
      const asks = source === compaction ? { asks: 'compaction' as const } : {}
      provenance.push({ source, ...background, ...asks })
      continue
    }
    const of = live.includes(source) ? 'live' : 'said'
    if (!isLoopData(said)) {
      const who = of === 'live' ? 'the call' : 'the producer'
      return fail(unreadable(`what ${who} said of ${id} is not data`))
    }
    provenance.push({ source, ...background, [of]: said })
  }
  return succeed(provenance)
}

// A closed entry is a hole in the list: it was consumed before it closed.
const through = (entries: ReachQuestion['entries'], producer: 'tool' | 'model'): string =>
  String(
    entries.findLastIndex(
      (entry: AgentJournalEntry | undefined) =>
        entry?.kind === 'received' && entry.delivery.producer === producer,
    ) + 1,
  )

export function reachOf(
  snapshot: WorkSnapshot | null,
  question: ReachQuestion,
  sources: Readonly<{ background: InputSourceName; live: readonly InputSourceName[] }>,
): Outcome<SourceReachAnswer, Failure> {
  if (snapshot === null) return fail(unreadable('the session holds no work state'))
  const judged = judgeSourceReach({
    snapshot,
    execution: String(question.execution),
    toolEntriesThrough: through(question.entries, 'tool'),
    modelEntriesThrough: through(question.entries, 'model'),
    named: question.sources,
    ...sources,
  })
  return judged === 'not-interpreted'
    ? fail(unreadable('Session has not consumed every entry delivered to the execution'))
    : succeed(judged)
}
