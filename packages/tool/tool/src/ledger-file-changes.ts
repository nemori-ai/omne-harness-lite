import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  isReadOnlyCall,
  type FixedToolRequest,
  type ToolFailure,
  type ToolFileTouches,
  type ToolOperationId,
  type ToolResultVersion,
} from '@omne-harness/tool-contract'
import { tellsOfChange, type ToolTask } from '@omne-harness/tool-contract/provider'
import type { ToolLedgerFileChanges } from './construction.ts'
import { put, type Snapshot } from './ledger-decider.ts'
import { taskKey, type LedgerDomain, type LedgerWrite, type PendingCall } from './ledger-store.ts'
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
  const isInInstance = request.directory?.roots.some(({ workspace }) => workspace !== null)
  if (isInInstance !== true || !mayHaveChanged(request, ended)) return []
  const result = ended.kind === 'over' ? ended.result : null
  const owed = { operation, state: 'pending', diagnostic: null, result } as const
  return [put({ kind: 'task', task: { kind: 'file-changes', ...owed } })]
}

const debtOf = ({ tasks }: Snapshot): Debt | undefined =>
  tasks.find((task): task is Debt => task.kind === 'file-changes')

const NOT_COMMITTED: Outcome<void, ToolFailure> = fail({
  kind: 'unavailable',
  dependency: 'ledger-store',
  diagnostic: 'it is not known whether the debt was paid',
})

export function createLedgerFileChanges({
  read,
  transact,
}: Pick<ReturnType<typeof createLedgerTransactions>, 'read' | 'transact'>): ToolLedgerFileChanges {
  const domainOf = ({ tenant, call }: PendingCall): LedgerDomain => ({ kind: 'call', tenant, call })
  return Object.freeze({
    async owed({ tenant, call }) {
      const snapshot = await read(domainOf({ tenant, call }))
      if ('failure' in snapshot) return snapshot
      const debt = debtOf(snapshot.ok)
      if (debt === undefined || snapshot.ok.call === null) return succeed(null)
      const { request } = snapshot.ok.call
      const result = debt.result === null ? undefined : snapshot.ok.results.get(debt.result)
      const touches = result?.value.fileTouches ?? NOT_SEEN
      return succeed({ tenant, call, operation: debt.operation, request, touches })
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
