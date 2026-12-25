import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  isReadOnlyCall,
  pinnedRoots,
  type FixedToolRequest,
  type ToolFailure,
  type ToolFileTouches,
  type ToolOperationId,
  type ToolResultVersion,
} from '@omne-harness/tool-contract'
import { tellsOfChange, type ToolTask } from '@omne-harness/tool-contract/provider'
import type { ToolLedgerFileChanges } from './construction.ts'
import { put, snapshotOf, type Snapshot } from './ledger-decider.ts'
import { hasPendingWork } from './ledger-pending.ts'
import {
  taskKey,
  type LedgerDomain,
  type LedgerRecord,
  type LedgerWrite,
  type PendingCall,
} from './ledger-store.ts'
import type { createLedgerTransactions } from './ledger-transactions.ts'

export type EndedRun =
  | Readonly<{ kind: 'over'; result: ToolResultVersion; touches: ToolFileTouches | undefined }>
  | Readonly<{ kind: 'lost' }>

type Debt = Extract<ToolTask, { kind: 'file-changes' }>

const NOT_SEEN: ToolFileTouches = { instances: [], isWhole: false }

function mayHaveChanged(
  { availability: { definition }, command }: FixedToolRequest,
  ended: EndedRun,
): boolean {
  if (ended.kind === 'over') return tellsOfChange(ended.touches)
  return definition.declarations.environment !== null && !isReadOnlyCall(definition, command)
}

/** What the end of a run owes, for the commit that ends it: whoever keeps a record of the files is to be told. */
export function owedFileChanges(
  request: FixedToolRequest,
  operation: ToolOperationId,
  ended: EndedRun,
): LedgerWrite[] {
  const { instances } = pinnedRoots(request.directory)
  if (instances.length === 0 || !mayHaveChanged(request, ended)) return []
  const result = ended.kind === 'over' ? ended.result : null
  const owed = { operation, state: 'pending', diagnostic: null, result } as const
  return [put({ kind: 'task', task: { kind: 'file-changes', ...owed } })]
}

const isDebt = (task: ToolTask): task is Debt => task.kind === 'file-changes'

const debtOf = ({ tasks }: Snapshot): Debt | undefined => tasks.find(isDebt)

const isOther = (record: LedgerRecord) => record.kind !== 'task' || !isDebt(record.task)

const NOT_COMMITTED: Outcome<void, ToolFailure> = fail({
  kind: 'unavailable',
  dependency: 'ledger-store',
  diagnostic: 'it is not known whether the debt was paid',
})

export function createLedgerFileChanges({
  readDomain,
  transact,
}: Pick<
  ReturnType<typeof createLedgerTransactions>,
  'readDomain' | 'transact'
>): ToolLedgerFileChanges {
  const domainOf = ({ tenant, call }: PendingCall): LedgerDomain => ({ kind: 'call', tenant, call })
  return Object.freeze({
    async owed({ tenant, call }) {
      const domain = domainOf({ tenant, call })
      const read = await readDomain(domain)
      if ('failure' in read) return read
      const snapshot = snapshotOf(domain, read.ok)
      const debt = debtOf(snapshot)
      if (debt === undefined || snapshot.call === null) return succeed(null)
      const { request } = snapshot.call
      const result = debt.result === null ? undefined : snapshot.results.get(debt.result)
      return succeed({
        tenant,
        call,
        operation: debt.operation,
        request,
        pinned: pinnedRoots(request.directory).instances,
        touches: result?.value.fileTouches ?? NOT_SEEN,
        isAlone: !hasPendingWork(read.ok.records.filter(isOther)),
      })
    },
    told: ({ tenant, call, operation }) =>
      transact<void>(
        domainOf({ tenant, call }),
        null,
        snapshot => {
          const debt = debtOf(snapshot)
          return debt?.operation === operation
            ? { kind: 'commit', writes: [{ kind: 'delete', key: taskKey(debt) }], value: undefined }
            : { kind: 'reply', outcome: succeed(undefined) }
        },
        NOT_COMMITTED,
      ),
  } satisfies ToolLedgerFileChanges)
}
