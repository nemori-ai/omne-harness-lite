import type { Aggregate } from './aggregate.ts'
import type { NamedChange } from './change.ts'
import type { DrbAttached, Given, Lacking, SelectedMember } from './attachment.ts'
import type { Derived } from './derive.ts'
import type { Standing } from './lifecycle.ts'
import type { Calling, Consumer, PortAnswer, PortRead } from './ports.ts'
import type { Impact } from './release.ts'
import type { Follow, Followed, Level, Recipient } from './subscriptions.ts'
import type {
  Asker,
  Availability,
  ChangesAnswer,
  KindView,
  Resolved,
  SettleEvent,
} from './resource.ts'
import type {
  Actor,
  Changed,
  Drb,
  DrbId,
  Instant,
  Json,
  Member,
  MemberCheck,
  MemberId,
  MemberPath,
  RecordKind,
  RecordRead,
  Refusal,
  ResourceRef,
  Role,
  SleepPolicy,
  TenantId,
} from './values.ts'

/** The four answers every operation of DRB uses. A refusal is a value, never a throw. */
export type Outcome<T> =
  | Readonly<{ kind: 'done'; value: T }>
  | Readonly<{ kind: 'refused'; refusal: Refusal }>
  | Readonly<{ kind: 'basis-unavailable'; reason: string; lasting?: boolean }>
  | Readonly<{ kind: 'unknown' }>

/** What a commit owes another domain; it is handed over after the commit, and again after a restart. */
export type OutboxItem =
  | Readonly<{
      id: string
      kind: 'source-closed'
      drb: DrbId
      how: 'released' | 'deleted'
      at: Instant
    }>
  | Readonly<{
      id: string
      kind: 'member-life'
      holder: DrbId
      member: DrbId
      how: 'released' | 'deleted'
      at: Instant
      outers?: readonly DrbId[]
    }>
  | Readonly<{
      id: string
      kind: 'operation'
      drb: DrbId
      seq: number
      by: Actor
      member: MemberPath
      operation: string
      call: string | null
      at: Instant
      outers?: readonly DrbId[]
    }>
  | Readonly<{
      id: string
      kind: 'woke'
      drb: DrbId
      seq: number
      by: Actor
      checks: readonly MemberCheck[]
      at: Instant
      outers?: readonly DrbId[]
    }>
  | Readonly<{ id: string; kind: 'subscriptions'; at: Instant }>
  | Readonly<{
      id: string
      kind: 'select'
      drb: DrbId
      consumer: string
      scope: string
      request: string
      by: Actor
      at: Instant
    }>
  | Readonly<{ id: string; kind: 'unsubscribe-members'; drb: DrbId; at: Instant }>
  | Readonly<{
      id: string
      kind: 'note'
      drb: DrbId
      seq: number
      by: Actor
      member: MemberPath | null
      words: string
      at: Instant
      outers?: readonly DrbId[]
    }>

/** What DRB settles itself when its turn comes. `select`: a consumer that is still to select the DRB made for it. */
export type OwnItem =
  | Readonly<{ kind: 'subscriptions' | 'unsubscribe-members' }>
  | Extract<OutboxItem, { kind: 'select' }>

export type PendingSettle = Readonly<{
  drb: DrbId
  member: MemberId
  event: SettleEvent
  since: Instant
  reason: string
  ref?: ResourceRef
  role?: string
}>

export type OperationView = Readonly<{
  name: string
  summary: string
  parameters: Json
  effect: 'internal' | 'external'
  conditions: readonly string[]
}>
export type MemberView = Readonly<{
  member: Member
  resolved: Resolved
  availability: Availability
  operations: readonly OperationView[] | Readonly<{ unsupported: string }>
  changes: ChangesAnswer
}>
export type DrbView = Readonly<{
  drb: Drb
  standing: Standing
  members: readonly MemberView[] | null
  aggregate: Aggregate | null
  users: PortRead<readonly Omit<Consumer, 'drb'>[]>
  subscribers: PortRead<readonly string[]>
  follows: readonly Follow[]
  recorded: number
  recent: readonly RecordRead[]
  handoffs: readonly RecordRead[]
  pending: readonly PendingSettle[]
}>

export type NewMember = Readonly<{ ref: ResourceRef; role: Role }>
export type CreateInput = Readonly<{
  title: string
  purpose: string
  scope: string
  members: readonly NewMember[]
  sleep?: SleepPolicy
  request: string
}>
export type DeriveInput = Omit<CreateInput, 'members'> &
  Readonly<{
    from: DrbId
    keep: readonly Readonly<{ member: MemberId; ref?: ResourceRef; role?: Role }>[]
    reference: boolean
    add: readonly NewMember[]
  }>
export type Created = Readonly<{ drb: Drb; recalled: boolean; members: readonly MemberView[] }>
export type ListQuery = Readonly<{
  state: 'open' | 'released'
  text: string
  limit: number
  unnamed?: true
}>
export type Listed = Readonly<{ drbs: readonly Drb[]; unnamed: number }>

export type DoInput = Readonly<{
  drb: DrbId
  operation: string
  input: Json
  request: string | null
}>
export type Done = Readonly<{ call: string | null; result: Json; recalled: boolean }>

export type ImpactView = Readonly<{
  action: 'release' | 'delete'
  open: boolean
  impact: Impact
  /** What the person confirms: the digest of the impact in its canonical text. */
  basis: string
  stays: readonly string[]
  seenSeq: number
  calls: readonly string[]
}>
export type Closed = Readonly<{ drb: Drb; pending: readonly string[] }>

type Unusable = Readonly<{ state: 'unusable'; reason: string }>
export type Adopted =
  | (Derived & Readonly<{ state: 'usable'; revision: number; lacking: readonly Lacking[] }>)
  | Unusable
export type Selection =
  | (Derived & Readonly<{ state: 'usable'; revision: number; members: readonly SelectedMember[] }>)
  | Unusable

export interface DrbManage {
  kinds(asker: Asker): Promise<Outcome<readonly KindView[]>>
  show(asker: Asker, id: DrbId): Promise<Outcome<DrbView>>
  list(asker: Asker, query: ListQuery): Promise<Outcome<Listed>>
  create(asker: Asker, by: Actor, input: CreateInput): Promise<Outcome<Created>>
  derive(asker: Asker, by: Actor, input: DeriveInput): Promise<Outcome<Created>>
  adjust(
    asker: Asker,
    by: Actor,
    id: DrbId,
    expected: number,
    change: NamedChange,
  ): Promise<Outcome<Readonly<{ drb: Drb; added: readonly MemberId[] }>>>
  history(
    asker: Asker,
    id: DrbId,
    after: number,
    limit: number,
    kinds?: readonly RecordKind[],
  ): Promise<Outcome<readonly RecordRead[]>>
}

export type FollowInput = Readonly<{
  recipient: Recipient
  drb: DrbId
  member: string | null
  level?: Level
}>

/** `left`: the DRB it selected; null when it selected something else, or nothing. */
export type Left = Readonly<{ changed: boolean; left: DrbId | null }>

export interface DrbUse {
  use(
    asker: Asker,
    by: Actor,
    consumer: string,
    drb: DrbId,
    request: string,
    frees?: readonly string[],
  ): Promise<Outcome<null>>
  leave(
    asker: Asker,
    by: Actor,
    consumer: string,
    request: string,
    frees?: readonly string[],
  ): Promise<Outcome<Left>>
  moved(asker: Asker, by: Actor, consumer: string, to: DrbId | null): Promise<Outcome<null>>
  subscribe(asker: Asker, input: FollowInput): Promise<Outcome<Followed>>
  unsubscribe(asker: Asker, input: FollowInput): Promise<Outcome<Followed>>
  standing(asker: Asker, drb: DrbId): Promise<Outcome<Standing>>
  usersOf(asker: Asker, drb: DrbId): Promise<Outcome<readonly string[]>>
  handoff(
    asker: Asker,
    by: Actor,
    input: Readonly<{ drb: DrbId; to: string; request: string; words: string }>,
  ): Promise<Outcome<null>>
  note(asker: Asker, by: Actor, input: NoteInput): Promise<Outcome<Noted>>
}
export type NoteInput = Readonly<{
  drb: DrbId
  member: string | null
  words: string
  request: string | null
}>
export type Noted = Readonly<{ seq: number; recalled: boolean }>

export interface DrbOperate {
  do(asker: Asker, by: Actor, input: DoInput, calling?: Calling): Promise<Outcome<Done>>
}

export interface DrbClose {
  impact(asker: Asker, id: DrbId, action: 'release' | 'delete'): Promise<Outcome<ImpactView>>
  release(asker: Asker, by: Actor, id: DrbId, basis: string): Promise<Outcome<Closed>>
  delete(asker: Asker, by: Actor, id: DrbId, basis: string): Promise<Outcome<Closed>>
  sleep(asker: Asker, by: Actor, id: DrbId): Promise<Outcome<Closed>>
  wake(asker: Asker, by: Actor, id: DrbId): Promise<Outcome<Closed>>
  idle(asker: Asker, by: Actor): Promise<Outcome<IdleSweep>>
  retry(asker: Asker, by: Actor): Promise<Outcome<SettleSweep>>
  unsettled(asker: Asker): Promise<Outcome<readonly Unsettled[]>>
}
export type IdleSweep = Readonly<{
  slept: readonly DrbId[]
  woke: readonly DrbId[]
  unread: readonly Readonly<{ drb: DrbId; reason: string }>[]
  due?: Instant | null
  asleep?: number
}>
export type SettleKey = Readonly<{ drb: DrbId; member: MemberId; event: SettleEvent }>
export type SettleSweep = Readonly<{
  settled: readonly SettleKey[]
  left: readonly (SettleKey & Readonly<{ reason: string }>)[]
}>
export type Unsettled = Readonly<{
  drb: DrbId
  title: string
  roles: readonly string[]
  since: Instant
}>

export type GivenMark = Readonly<{
  mark: string
  ref: ResourceRef
  name: string
  attached: boolean
  gave: Given
  lets: readonly Given[]
}>

export interface DrbSelections {
  of(asker: Asker, id: DrbId): Promise<Outcome<Selection>>
  /** The marks of these DRBs, and those of the ones carried so far that still stand; one that a person took off is not among them. */
  marks(
    asker: Asker,
    drbs: readonly DrbId[],
    carried: readonly string[],
  ): Promise<Outcome<readonly GivenMark[]>>
  changed(asker: Asker, id: DrbId): Promise<Outcome<Changed | null>>
  adopt(asker: Asker, id: DrbId, key: string): Promise<Outcome<Adopted>>
  adopted(asker: Asker, key: string): Promise<Outcome<Adopted | null>>
}

export interface DrbOutbox {
  pending(tenant: TenantId): Promise<PortRead<readonly OutboxItem[]>>
  handed(tenant: TenantId, id: string): Promise<PortAnswer>
  settle(tenant: TenantId, item: OwnItem): Promise<PortAnswer>
}

export type DrbServices = Readonly<{
  manage: DrbManage
  use: DrbUse
  operate: DrbOperate
  close: DrbClose
  attached: DrbAttached
  selection: DrbSelections
  outbox: DrbOutbox
}>
