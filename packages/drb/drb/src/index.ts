export { askingOf, type Asking } from './asking.ts'
export { done, refused, unavailable, uncommitted, UNKNOWN } from './outcome.ts'
export { createAttached } from './services/attached.ts'
export { createClose } from './services/close.ts'
export type { DrbDependencies } from './services/context.ts'
export { createManage } from './services/manage.ts'
export { createOperate } from './services/operate.ts'
export { createSelection } from './services/selection.ts'
export { createUse } from './services/use.ts'
export {
  writeSubscription,
  type SubscriptionCommand,
  type SubscriptionResult,
} from './transactions/subscribe.ts'
export type { DrbStore, InUse, RecordedUse, StoreAnswer, StoreRead } from './store.ts'
export {
  attach,
  endAttach,
  type AttachCommand,
  type AttachEndCommand,
  type AttachRecord,
  type AttachResult,
} from './transactions/attach.ts'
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
  type NewDrb,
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
export { marksOf, stillUsing, type UseMark } from './use-records.ts'
export {
  drbsIn,
  graphAround,
  type AdoptedSelection,
  type DrbTxn,
  type OperationEntry,
  type RequestRecord,
} from './txn.ts'

import { actorSchema, refusal, type DrbServices, type PortAnswer } from '@omne-harness/drb-contract'
import { refused } from './outcome.ts'
import { createAttached } from './services/attached.ts'
import { createClose } from './services/close.ts'
import type { DrbDependencies } from './services/context.ts'
import { selectOwed } from './services/finish.ts'
import { createManage } from './services/manage.ts'
import { createOperate } from './services/operate.ts'
import { createSelection } from './services/selection.ts'
import { settlingOf } from './services/subscriptions.ts'
import { createUse } from './services/use.ts'

const INVALID_ACTOR = refused(
  refusal(
    'invalid-actor',
    'who acts is no person, no agent of a session and no component of the system',
    'name who acts: a person, an agent with the session it works in, or a system component',
  ),
)

type Entry = (...args: never[]) => Promise<unknown>

/** The entries that record who acted take the actor second: one that is no actor is refused before anything is read or written. */
function actorChecked<S extends object>(service: S, names: readonly (keyof S)[]): S {
  const checked = names.map(name => {
    const entry = service[name] as Entry
    const guarded = (...args: unknown[]) =>
      actorSchema.safeParse(args[1]).success
        ? entry.apply(service, args as never[])
        : Promise.resolve(INVALID_ACTOR)
    return [name, guarded] as const
  })
  return { ...service, ...Object.fromEntries(checked) }
}

/** The application services of DRB over a repository, the resource kinds and the ports as they are adapted now. */
export function createDrbServices(deps: DrbDependencies): DrbServices {
  const { store } = deps
  return {
    manage: actorChecked(createManage(deps), ['create', 'derive', 'adjust']),
    use: actorChecked(createUse(deps), ['use', 'leave', 'moved', 'handoff']),
    operate: actorChecked(createOperate(deps), ['do']),
    close: actorChecked(createClose(deps), ['release', 'delete', 'sleep', 'wake', 'idle']),
    attached: actorChecked(createAttached(deps), ['change', 'adjust', 'make', 'forNew', 'another']),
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
      settle: (tenant, item): Promise<PortAnswer> =>
        item.kind === 'select'
          ? selectOwed(deps, { tenant, principal: null }, item)
          : settlingOf(deps).owed(tenant, item.kind),
    },
  }
}
