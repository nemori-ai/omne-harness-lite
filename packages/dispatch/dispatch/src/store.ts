import {
  isOpen,
  type Dispatch,
  type DispatchId,
  type DispatchQuery,
  type LineRef,
  type SessionRef,
  type TenantId,
} from '@omne-harness/dispatch-contract'
import type {
  AcceptCommand,
  AcceptResult,
  DeliveryCommand,
  DeliveryResult,
  DropCommand,
  EventCommand,
  EventResult,
  NoticeCommand,
  NoticeResult,
  StopCommand,
} from './transactions.ts'

/** What a commit answered. `unknown`: it is not known whether the facts were written. */
export type StoreAnswer<T> =
  | Readonly<{ kind: 'committed'; value: T }>
  | Readonly<{ kind: 'rolled-back' }>
  | Readonly<{ kind: 'unknown' }>

/** A read either returns the facts or says it could not read. It never answers empty instead. */
export type StoreRead<T> = Readonly<{ kind: 'read'; value: T }> | Readonly<{ kind: 'unavailable' }>

/** What the registry lists by: `dispatcher` is that one session here, `line` every session of the work. */
export type DispatchRows = Omit<DispatchQuery, 'by'> &
  Readonly<{ by: DispatchQuery['by'] | Readonly<{ line: LineRef }> }>

/** The registry of dispatches, in the words of the domain. Each write is one commit of one tenant and runs one script. */
export interface DispatchStore {
  accept(tenant: TenantId, command: AcceptCommand): Promise<StoreAnswer<AcceptResult>>
  apply(tenant: TenantId, command: EventCommand): Promise<StoreAnswer<EventResult>>
  recordDelivery(tenant: TenantId, command: DeliveryCommand): Promise<StoreAnswer<DeliveryResult>>
  recordNotice(tenant: TenantId, command: NoticeCommand): Promise<StoreAnswer<NoticeResult>>
  confirmStop(tenant: TenantId, command: StopCommand): Promise<StoreAnswer<Dispatch | null>>
  dropCopies(tenant: TenantId, command: DropCommand): Promise<StoreAnswer<Dispatch | null>>

  dispatch(tenant: TenantId, id: DispatchId): Promise<StoreRead<Dispatch | null>>
  ofSession(tenant: TenantId, session: SessionRef): Promise<StoreRead<Dispatch | null>>
  openOf(tenant: TenantId, line: LineRef): Promise<StoreRead<number>>
  list(tenant: TenantId, query: DispatchRows): Promise<StoreRead<readonly Dispatch[]>>
  /** The dispatches that still have a step to take: open, an outcome not handed over, a stop not confirmed. */
  unfinished(tenant: TenantId): Promise<StoreRead<readonly Dispatch[]>>
}

/** True when a dispatch still has a step to take: it is open, its outcome or its event is not handed over, its stop is not confirmed, or its copies are to be discarded. */
export const isUnfinished = (dispatch: Dispatch): boolean =>
  isOpen(dispatch) ||
  dispatch.delivery?.kind === 'pending' ||
  dispatch.notice === 'pending' ||
  dispatch.stop === 'requested' ||
  dispatch.isolation?.copies.kind === 'dropping'
