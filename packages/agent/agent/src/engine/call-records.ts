import type { AgentEventBody, LoopRecordEntry, LoopRecordView } from '@omne-harness/agent-contract'

export type CallRecord = Extract<AgentEventBody, { kind: 'call-recorded' }>
type Recorded = Pick<CallRecord, 'call' | 'request' | 'answer'>

const WITHDRAWN: CallRecord['answer'] = Object.freeze({ kind: 'withdrawn' })

const NAMED_FOR_PEOPLE: ReadonlySet<string> = new Set(['chat', 'decide', 'generate'])

// The loop's own calls a person reads: Tool's (a tool, code or agent node) and the named model calls.
const forPeople = (target: Readonly<{ kind: string; named?: unknown }>): boolean =>
  target.kind === 'tool' || NAMED_FOR_PEOPLE.has(String(target.named))

/** What this write tells of calls a person reads: the answer fed to one, or that a cancel withdraws it; each with what the call was asked. */
export function recordedForPeople(
  view: LoopRecordView,
  append: readonly LoopRecordEntry[],
): readonly Recorded[] {
  return append.flatMap(entry => {
    if (entry.kind !== 'fed' && entry.kind !== 'stopping') return []
    const opened = view.calls[entry.call - 1]
    if (opened === undefined || !('target' in opened) || !forPeople(opened.target)) return []
    if (opened.request === undefined)
      throw new TypeError(`call ${entry.call} was asked with no request`)
    const answer = entry.kind === 'fed' ? entry.answer : WITHDRAWN
    return [{ call: entry.call, request: opened.request, answer }]
  })
}
