import type {
  ContentRef,
  Dispatch,
  DispatchFailure,
  DispatchId,
  InterruptedNodes,
  ModelSelection,
  SessionRef,
  TenantId,
} from '@omne-harness/dispatch-contract'
import type { PortRead } from './ports.ts'

/** A session as the directory of its tenant gives it: how many layers of sessions can still be below it, the definition it runs, its permission mode now. */
export type SessionRow = Readonly<{
  session: SessionRef
  room: number
  archived: boolean
  agent: string
  permission: string
}>

export type SessionToCreate = Readonly<{
  session: SessionRef
  dispatch: Pick<
    Dispatch,
    | 'id'
    | 'mode'
    | 'dispatcher'
    | 'call'
    | 'agent'
    | 'instruction'
    | 'expectation'
    | 'shape'
    | 'context'
    | 'place'
    | 'loop'
    | 'model'
    | 'name'
    | 'isolation'
    | 'allow'
  >
  permission: string
}>

export type CreateAnswer =
  | Readonly<{ kind: 'created' }>
  | Readonly<{ kind: 'failed'; detail: string }>
  | Readonly<{ kind: 'unknown' }>

export type MadeAnswer = 'made' | 'never' | 'unknown'

export type PlaceAnswer =
  | Readonly<{ kind: 'usable'; place: string }>
  | Readonly<{ kind: 'unusable'; detail: string }>

/** Where the run an input started is now. `absent`: the session has no such input. `between`: the last run of its work completed, and something can open another by itself. */
export type InputFate =
  | Readonly<{ kind: 'absent' | 'waiting' | 'running' }>
  | Readonly<{ kind: 'between' }>
  | Readonly<{ kind: 'ended'; reply: string }>
  | Readonly<{ kind: 'failed'; detail: string }>
  | Readonly<{ kind: 'cancelled'; detail: string }>

export type InputToSend = Readonly<{
  to: SessionRef
  input: string
  source: 'dispatch.report' | 'dispatch.message'
  text: string
  from: Readonly<{ session: SessionRef; agent: string | null }>
  media?: readonly ContentRef[]
  dispatch?: DispatchId
  call?: string
  failure?: DispatchFailure
}>

export type SendAnswer =
  | Readonly<{ kind: 'sent' }>
  | Readonly<{ kind: 'refused'; reason: 'archived' | 'no-such-session' }>
  | Readonly<{ kind: 'refused'; reason: 'media-unreadable'; detail: string }>
  | Readonly<{ kind: 'unknown' }>

export type CancelAnswer =
  | Readonly<{ kind: 'stopped'; nodes: InterruptedNodes }>
  | Readonly<{ kind: 'requested' | 'unknown' }>

export type Started = Pick<Dispatch, 'id' | 'session' | 'mode'>

/** What this group needs of sessions. Every write goes through a public operation of Session, and doing it again under the same identity recalls it. */
export interface DispatchSessions {
  sessionOf(tenant: TenantId, dispatch: DispatchId): SessionRef
  /** The row of a session of this tenant, or null when the tenant has none of that identity. */
  row(tenant: TenantId, session: SessionRef): Promise<PortRead<SessionRow | null>>
  modelOf(tenant: TenantId, session: SessionRef): Promise<PortRead<ModelSelection | null>>
  placeOf(tenant: TenantId, session: SessionRef): Promise<PortRead<PlaceAnswer>>
  create(tenant: TenantId, creation: SessionToCreate): Promise<CreateAnswer>
  /** Whether the session of a dispatch was made with its work, for good. Where it is not there, its identity is taken without the work, so a creation still on its way makes nothing. */
  wasMade(tenant: TenantId, asked: Omit<SessionToCreate, 'permission'>): Promise<MadeAnswer>
  startFate(tenant: TenantId, dispatch: Started): Promise<PortRead<InputFate>>
  send(tenant: TenantId, input: InputToSend): Promise<SendAnswer>
  /** Asks the run the starting input of this session started to stop. */
  cancelStart(tenant: TenantId, dispatch: Started): Promise<CancelAnswer>
}
