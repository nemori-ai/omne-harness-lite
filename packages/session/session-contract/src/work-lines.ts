import type { TenantId } from '@omne-harness/legal-identity'
import type { Delivery } from './delivery.ts'
import type { InputId, SessionId } from './identity.ts'
import type { InputSourceName } from './input-sources.ts'
import type { SessionLineId, SessionLineRead } from './line.ts'
import type { RoutedInput, WorkSnapshot } from './values.ts'

type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>
export type WorkAt = Readonly<{ tenant: TenantId; session: SessionId }>
type Unread = Readonly<{ kind: 'none' }> | Readonly<{ kind: 'unavailable' }>

/** How the session that goes on with some work stands. `waiting`: no Run is going, and an input or a call in the background is to open one. */
export type WorkStands = 'running' | 'waiting' | 'quiet' | 'archived' | 'frozen'

/** Who goes on with the work of a session, and how it stands: all of it of one snapshot. */
export type WorkStanding =
  | Readonly<{
      kind: 'work'
      line: SessionLineId
      session: SessionId
      stands: WorkStands
      work: WorkSnapshot
    }>
  /** `from` handed the work on, and the session that goes on is not created yet: the work is neither at rest nor over. */
  | Readonly<{ kind: 'on-the-way'; line: SessionLineId; from: SessionId }>
  | Unread

/** One request to the work of a session. It is sent from the session it was first addressed to, so that a request made again is recognised. */
export type WorkRequest<P> = Readonly<{
  principal: P
  tenant: TenantId
  address: SessionId
  source: InputSourceName
  request: string
  /** The input of the request in the session that takes it. */
  input(id: InputId, session: SessionId): Ordinary
}>
export type WorkSent =
  | Readonly<{ kind: 'arrived'; session: SessionId; input: InputId }>
  | Exclude<Delivery, { kind: 'arrived' }>

/** `stopped`: it is at rest, and no Run of it is to come. `asked`: the Run going on was told to end; ask again. */
export type WorkStop = 'stopped' | 'asked' | 'later'

/** `acts`: the session goes on with its work, so its agent speaks for it. `moved`: another session does. */
export type WorkVoice =
  | Readonly<{ kind: 'acts'; line: SessionLineId }>
  | Readonly<{ kind: 'moved'; to: SessionId }>
  | Unread

/**
 * The work of a session, whichever session goes on with it. What a domain keeps for a session's work it keeps under
 * `lineOf`; whatever it asks of that work, or does to it, it asks and does here.
 */
export interface WorkLines<P> {
  lineOf(at: WorkAt): Promise<Readonly<{ kind: 'line'; line: SessionLineId }> | Unread>
  standing(at: WorkAt): Promise<WorkStanding>
  send(request: WorkRequest<P>): Promise<WorkSent>
  stop(at: WorkAt & Readonly<{ request: string; urgency: 'graceful' | 'force' }>): Promise<WorkStop>
  /** For an agent alone: a person speaks for the work from any of its sessions. */
  voiceOf(at: WorkAt): Promise<WorkVoice>
  /** The sessions the work went through, for a reader of what was done in each of them. */
  segments(at: WorkAt): Promise<SessionLineRead>
}
