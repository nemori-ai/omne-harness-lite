export { askingOf, type Asking } from './asking.ts'
export { done, refused, unavailable, uncommitted, UNKNOWN } from './outcome.ts'
export { createClose } from './services/close.ts'
export type { DrbDependencies } from './services/context.ts'
export { createManage } from './services/manage.ts'
export { createOperate } from './services/operate.ts'
export { createSelection } from './services/selection.ts'
export { createUse } from './services/use.ts'
export type { DrbStore, StoreAnswer, StoreRead } from './store.ts'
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
export { adoptSelection, type AdoptCommand, type AdoptResult } from './transactions/select.ts'
export type { AdoptedSelection, DrbTxn, OperationEntry, RequestRecord } from './txn.ts'

import type { DrbServices, PortAnswer } from '@omne-harness/drb-contract'
import { createClose } from './services/close.ts'
import type { DrbDependencies } from './services/context.ts'
import { createManage } from './services/manage.ts'
import { createOperate } from './services/operate.ts'
import { createSelection } from './services/selection.ts'
import { createUse } from './services/use.ts'

/** The application services of DRB over a repository, the resource kinds and the ports as they are adapted now. */
export function createDrbServices(deps: DrbDependencies): DrbServices {
  const { store } = deps
  return {
    manage: createManage(deps),
    use: createUse(deps),
    operate: createOperate(deps),
    close: createClose(deps),
    selection: createSelection(deps),
    outbox: {
      async pending(tenant) {
        const read = await store.outbox(tenant)
        return read.kind === 'read'
          ? read
          : { kind: 'unavailable', reason: 'the DRB storage cannot be read now' }
      },
      async handed(tenant, id): Promise<PortAnswer> {
        const answer = await store.dropOutbox(tenant, id)
        if (answer.kind === 'committed') return { kind: 'done' }
        return answer.kind === 'unknown'
          ? { kind: 'unknown' }
          : { kind: 'unavailable', reason: 'the DRB storage did not commit' }
      },
    },
  }
}
