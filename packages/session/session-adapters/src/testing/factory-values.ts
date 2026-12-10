import {
  type AcceptedInput,
  type AgentJournal,
  type CallerCommit,
  type ExecutionMutation,
  type LoopJournalCommit,
} from '@omne-harness/agent-contract'
import {
  type HistoryEntry,
  type InputId as SessionInputId,
  type RunTerminal,
} from '@omne-harness/session-contract'
import { type CommonRoot } from './root.ts'
import { type JournalWrite } from './journal.ts'
import { canonical } from './session-values.ts'

// Values of the memory Session journal factory that read none of its state.

// The caller a Journal write brings to a joint Session commit. A compaction result joins through
// the context transition that adopts it, or through its processing when that says it ended unadopted.
export function sessionCaller<P>(input: ExecutionMutation<P>, method: JournalWrite): CallerCommit {
  const caller =
    method === 'appendLoop'
      ? (input as LoopJournalCommit<P>).caller
      : method === 'recordResult'
        ? (input as Parameters<AgentJournal<P>['recordResult']>[0]).transfer
        : { kind: 'none' as const }
  if (caller.kind !== 'custody' && caller.kind !== 'processed') return caller
  if (caller.result.producer.kind !== 'compaction') return caller
  return caller.kind === 'processed' && caller.compaction !== undefined ? caller : { kind: 'none' }
}

export function cancelBatchRow(root: CommonRoot, terminal: RunTerminal): HistoryEntry {
  for (const row of root.sources.rowsById.values())
    if (
      row.kind === 'run.terminal' &&
      canonical(row.origin.source) === canonical(terminal.evidence)
    )
      return row
  throw new Error('session double defect: a Run terminal without its SE26 row')
}

type AdmittedInputs = ReadonlyMap<
  SessionInputId,
  Readonly<{ origin: unknown; message: unknown }> | undefined
>

export const admittedBy =
  (inputs: AdmittedInputs) =>
  (input: AcceptedInput): boolean => {
    const admitted = inputs.get(String(input.id) as SessionInputId)
    return (
      admitted !== undefined &&
      canonical(admitted.origin) === canonical(input.source) &&
      canonical(admitted.message) === canonical(input.content)
    )
  }

export function recordAdmissions<Row extends { ordinal: string }>(
  directory: Pick<Map<SessionInputId, readonly Row[]>, 'get' | 'set'>,
  admitted: readonly AcceptedInput[],
  row: Omit<Row, 'ordinal'>,
): void {
  for (const { id } of admitted) {
    const key = String(id) as SessionInputId
    const rows = directory.get(key) ?? []
    directory.set(key, [...rows, { ordinal: String(rows.length), ...row } as Row])
  }
}
