import type { Asker, ResourceKind } from './resource.ts'
import type { DrbId, HandoffStanding, Instant, Json, TenantId } from './values.ts'

/** What a port read. Anything but `read` means it is not known: it never means there is none. */
export type PortRead<T> =
  | Readonly<{ kind: 'read'; value: T }>
  | Readonly<{ kind: 'unavailable'; reason: string }>

export type Consumer = Readonly<{ ref: string; idleSince: Instant | null }>
/** The consumers (sessions) whose selected resource is one of these DRBs now. The selection is theirs: `select` asks for a change under a request key, the same key again being the same change. */
export interface Consumers {
  using(tenant: TenantId, drbs: readonly DrbId[]): Promise<PortRead<readonly Consumer[]>>
  select(asker: Asker, consumer: string, drb: DrbId | null, request: string): Promise<PortAnswer>
  selected(tenant: TenantId, consumer: string): Promise<PortRead<DrbId | null>>
}

export type PortAnswer =
  | Readonly<{ kind: 'done' }>
  | Readonly<{ kind: 'refused'; reason: string }>
  | Readonly<{ kind: 'unavailable'; reason: string }>
  | Readonly<{ kind: 'unknown' }>

/** The subscriptions to a DRB as a source of notifications. They are notification's facts. */
export interface Subscriptions {
  of(tenant: TenantId, drb: DrbId): Promise<PortRead<readonly string[]>>
  subscribe(asker: Asker, consumer: string, drb: DrbId, filter: Json | null): Promise<PortAnswer>
  unsubscribe(asker: Asker, consumer: string, drb: DrbId): Promise<PortAnswer>
  prune(tenant: TenantId, consumer: string, drbs: readonly DrbId[]): Promise<PortAnswer>
}

export interface Handoffs {
  able(asker: Asker, to: string): Promise<PortAnswer>
  hand(asker: Asker, to: string, input: string, words: string): Promise<PortAnswer>
  fate(asker: Asker, to: string, input: string): Promise<PortRead<HandoffStanding>>
}

export interface Schedules {
  intending(tenant: TenantId, drb: DrbId): Promise<PortRead<readonly string[]>>
}

export type CallOutcome =
  | Readonly<{ kind: 'called'; call: string; result: Json }>
  | Readonly<{ kind: 'refused'; reason: string }>
  | Readonly<{ kind: 'unavailable'; reason: string }>
  /** The call may have been made: `call` names it when that much is known. */
  | Readonly<{ kind: 'unknown'; call: string | null }>

export type Calling = (
  target: Readonly<{ tool: string; command: string }>,
  args: Json,
  accepted?: (call: string) => Promise<void>,
) => Promise<CallOutcome>

/** Tool's program calls, admitted by the gate of the target tool. `call` serves an asker who brings no `Calling` of its own, on the DRB the operation is done through; `accepted` names the call once the tool took it. */
export interface ProgramCalls {
  call(
    asker: Asker,
    target: Readonly<{ tool: string; command: string }>,
    args: Json,
    on: Readonly<{ drb: DrbId; accepted?: (call: string) => Promise<void> }>,
  ): Promise<CallOutcome>
  unsettled(asker: Asker, calls: readonly string[]): Promise<PortRead<readonly string[]>>
  outcome(asker: Asker, call: string): Promise<PortRead<Json>>
}

export interface Clock {
  now(): Instant
}

export type KindLookup =
  | Readonly<{ kind: 'registered'; resource: ResourceKind }>
  | Readonly<{ kind: 'absent' }>

/** The point `drb.resources` as a tenant reads it now. */
export interface ResourceKinds {
  lookup(name: string, tenant: TenantId): KindLookup
  list(tenant: TenantId): readonly Readonly<{ name: string; resource: ResourceKind }>[] | undefined
}

export type DrbPorts = Readonly<{
  consumers: Consumers | undefined
  subscriptions: Subscriptions | undefined
  handoffs: Handoffs | undefined
  schedules: Schedules | undefined
  programCalls: ProgramCalls | undefined
}>
