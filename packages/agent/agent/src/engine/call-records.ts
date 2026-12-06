import type { AgentEventBody, LoopRecordEntry, LoopRecordView } from '@omne-harness/agent-contract'

export type CallRecord = Extract<AgentEventBody, { kind: 'call-recorded' }>
type Fed = Extract<LoopRecordEntry, { kind: 'fed' }>

const NAMED_FOR_PEOPLE: ReadonlySet<string> = new Set(['chat', 'decide', 'generate'])

// The loop's own calls a person reads: Tool's (a tool, code or agent node) and the named model calls.
const forPeople = (target: Readonly<{ kind: string }>): boolean =>
  target.kind === 'tool' ||
  (target.kind === 'model' && 'named' in target && NAMED_FOR_PEOPLE.has(String(target.named)))

/** The answers this write feeds to calls a person reads, each with what the call was asked. */
export function fedForPeople(
  view: LoopRecordView,
  append: readonly LoopRecordEntry[],
): readonly (Fed & Readonly<{ request: CallRecord['request'] }>)[] {
  return append.flatMap(entry => {
    if (entry.kind !== 'fed') return []
    const opened = view.calls[entry.call - 1]
    if (opened === undefined || !('target' in opened) || !forPeople(opened.target)) return []
    if (opened.request === undefined)
      throw new TypeError(`call ${entry.call} was asked with no request`)
    return [{ ...entry, request: opened.request }]
  })
}
