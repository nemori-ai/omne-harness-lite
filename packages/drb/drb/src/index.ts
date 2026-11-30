export { askingOf, type Asking } from './asking.ts'
export { done, refused, unavailable, uncommitted, UNKNOWN, type Outcome } from './outcome.ts'
export type * from './ports.ts'
export { createClose, type Closed, type ImpactView } from './services/close.ts'
export type { DrbDependencies } from './services/context.ts'
export {
  createManage,
  type Created,
  type CreateInput,
  type DeriveInput,
  type DrbView,
  type MemberView,
  type NewMember,
  type OperationView,
} from './services/manage.ts'
export { createOperate, type DoInput, type Done } from './services/operate.ts'
export { createSelection, type Selection } from './services/selection.ts'
export { createUse } from './services/use.ts'
export type { DrbStore, ListQuery, StoreAnswer, StoreRead } from './store.ts'
export {
  closeDrb,
  dropOutbox,
  writePending,
  type CloseCommand,
  type CloseResult,
  type PendingCommand,
} from './transactions/close.ts'
export {
  adjustDrb,
  createDrb,
  sleepDrb,
  TENANT_REQUESTS,
  type AdjustCommand,
  type CreateCommand,
  type CreateResult,
  type SleepCommand,
  type SleepResult,
} from './transactions/manage.ts'
export {
  noteRecord,
  recordOperation,
  type NoteCommand,
  type NoteResult,
  type OperationCommand,
  type OperationResult,
} from './transactions/operate.ts'
export type { DrbTxn, OperationEntry, OutboxItem, PendingSettle, RequestRecord } from './txn.ts'

import { createClose } from './services/close.ts'
import type { DrbDependencies } from './services/context.ts'
import { createManage } from './services/manage.ts'
import { createOperate } from './services/operate.ts'
import { createSelection } from './services/selection.ts'
import { createUse } from './services/use.ts'

/** The application services of DRB: the one implementation the tool, the protocol and the adapters share. */
export function createDrbServices(deps: DrbDependencies) {
  return {
    manage: createManage(deps),
    use: createUse(deps),
    operate: createOperate(deps),
    close: createClose(deps),
    selection: createSelection(deps),
  }
}
export type DrbServices = ReturnType<typeof createDrbServices>
