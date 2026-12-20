import type {
  AgentJournal,
  CallerCommit,
  ExecutionMutation,
  LoopJournalCommit,
} from '@omne-harness/agent-contract'
import type { JournalWrite } from './testing/journal.ts'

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
