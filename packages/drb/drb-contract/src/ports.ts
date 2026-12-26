import type { Asker, ResourceKind } from './resource.ts'
import type { Recipient, Target, Wanted } from './subscriptions.ts'
import type { Selected, Selecting } from './attached.ts'
import type { HeldMark } from './attachment.ts'
import type {
  Actor,
  DrbId,
  HandoffStanding,
  Instant,
  Json,
  ResourceRef,
  TenantId,
} from './values.ts'

/** What a port read. Anything but `read` means it is not known: it never means there is none. */
export type PortRead<T> =
  | Readonly<{ kind: 'read'; value: T }>
  | Readonly<{ kind: 'unavailable'; reason: string }>

export type Consumer = Readonly<{ ref: string; drb: DrbId; idleSince: Instant | null }>
export type ConsumerLine = Readonly<{ line: string; head: string }>
export type ConsumerStands =
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'there'; archived: boolean; selected: Selected }>
/** What a person let go of: one mark, by its identity, for one directory or all it keeps (null). */
export type Freed = Readonly<{ mark: string; allows: string | null }>
/** The consumers (sessions) whose selected resource is one of these DRBs now; `kept` are the DRBs that an archived one still selects, which uses none until it comes back. The selection is theirs: `select` asks for a change under a request key, the same key again being the same change, whatever became of the target since; given what the asker saw, one that changed since is left as it is. What a person let go of is written down in the same commit. What it answers holds after a stop. A consumer may hand its work on to another: `line` names the work, `head` is the one at it now. */
export interface Consumers {
  using(tenant: TenantId, drbs: readonly DrbId[] | 'any'): Promise<PortRead<readonly Consumer[]>>
  kept(tenant: TenantId, drbs: readonly DrbId[] | 'any'): Promise<PortRead<ReadonlySet<DrbId>>>
  select(
    asker: Asker,
    by: Actor,
    consumer: string,
    to: Selecting,
    request: string,
    seen?: Selected,
    frees?: readonly Freed[],
  ): Promise<PortAnswer | Readonly<{ kind: 'changed' }>>
  selectable(asker: Asker, ref: ResourceRef): Promise<PortRead<boolean>>
  /** What keeps a consumer from writing now, by the same reckoning as the step it begins next; `over`: the directories asked after. */
  held(
    asker: Asker,
    consumer: string,
    over: readonly string[],
  ): Promise<PortRead<readonly HeldMark[]>>
  selected(tenant: TenantId, consumer: string): Promise<PortRead<Selected>>
  stands(tenant: TenantId, consumer: string): Promise<PortRead<ConsumerStands>>
  lineOf(tenant: TenantId, consumer: string): Promise<PortRead<ConsumerLine>>
}

export type PortAnswer =
  | Readonly<{ kind: 'done' }>
  | Readonly<{ kind: 'refused'; reason: string }>
  | Readonly<{ kind: 'unavailable'; reason: string }>
  | Readonly<{ kind: 'unknown' }>

/** The subscriptions to a DRB as a source of notifications. They are notification's facts. */
export interface Subscriptions {
  of(tenant: TenantId, drb: DrbId): Promise<PortRead<readonly string[]>>
  standing(
    tenant: TenantId,
    drb: DrbId,
  ): Promise<PortRead<readonly Readonly<{ consumer: string; origin: Json }>[]>>
  origin(asker: Asker, recipient: Recipient): Promise<PortRead<Json>>
  has(tenant: TenantId, recipient: Recipient, target: Target): Promise<PortRead<boolean>>
  write(tenant: TenantId, wanted: Wanted): Promise<PortAnswer>
  remove(tenant: TenantId, recipient: Recipient, target: Target): Promise<PortAnswer>
}

export type HandAnswer =
  | Exclude<PortAnswer, { kind: 'done' }>
  | Readonly<{ kind: 'done'; to: string }>
export interface Handoffs {
  able(asker: Asker, to: string): Promise<PortAnswer>
  hand(asker: Asker, to: string, input: string, words: string): Promise<HandAnswer>
  fate(asker: Asker, to: string, input: string): Promise<PortRead<HandoffStanding>>
}

export interface Schedules {
  intending(tenant: TenantId, drb: DrbId): Promise<PortRead<readonly string[]>>
}

export type CallOutcome =
  | Readonly<{ kind: 'called'; call: string; result: Json; value?: Json }>
  | Readonly<{ kind: 'refused'; reason: string; next?: string }>
  | Readonly<{ kind: 'unavailable'; reason: string }>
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
