import type {
  AcceptedInput,
  AgentExecutionId,
  AgentJournalEntry,
  Failure,
  InputProvenance,
  Reply,
  SourceReachAnswer,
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
  provenance(inputs: readonly AcceptedInput[]): Reply<readonly InputProvenance[]>
  reach(question: ReachQuestion): Reply<SourceReachAnswer>
}>

/** Session's log could not answer: the fact it is asked for is not readable now. */
export const unreadable = (diagnostic: string): Failure => ({
  kind: 'unavailable',
  owner: 'session-log',
  diagnostic,
})

/** Each input with the source it was admitted by; an outcome of a background call also names the call and how it ended. */
export function provenanceOf(
  inputs: readonly AcceptedInput[],
  sources: ReadonlyMap<string, string>,
  calls: WorkSnapshot['backgroundCalls'],
): Outcome<readonly InputProvenance[], Failure> {
  const provenance: InputProvenance[] = []
  for (const { id } of inputs) {
    const source = sources.get(String(id))
    if (source === undefined) return fail(unreadable(`no admission names the source of ${id}`))
    const call = calls?.find(item => item.input === String(id))
    provenance.push(
      call?.ended === undefined
        ? { source }
        : { source, background: { call: call.producer.call, ended: call.ended } },
    )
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
  sources: Readonly<{ background: InputSourceName; live: InputSourceName | null }>,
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
