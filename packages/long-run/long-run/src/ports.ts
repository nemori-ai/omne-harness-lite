import type {
  AgainstAnswers,
  AgainstRequest,
  ItemId,
  Lifted,
  LongRunCaller,
  LongRunRead,
  Quotes,
  Seen,
} from '@omne-harness/long-run-contract'

/** Asks a decision model which word of the person each ask goes against. Null: it was not answered in time. */
export interface LongRunHolding {
  readonly line: number
  ask(
    caller: LongRunCaller,
    input: Readonly<{ session: string; identity: string; request: AgainstRequest }>,
  ): Promise<AgainstAnswers | null>
}

export type LongRunAction = 'open' | 'view' | 'write' | 'end'
export interface LongRunAuthority {
  decide(
    caller: LongRunCaller,
    session: string,
    action: LongRunAction,
  ): Promise<'permitted' | 'denied' | 'unavailable'>
}

/** What a line of work is. `child`: another agent hands work to it, so nobody speaks in it. `unattended`: a conversation nobody is there for. */
export type LineKind = 'conversation' | 'unattended' | 'child' | 'archived' | 'none'
export interface LineSessions {
  kind(tenant: string, session: string): Promise<LongRunRead<LineKind>>
  /** Puts words of the system into the line, which wakes it. The same request arrives once. `sent`: it is there. */
  tell(
    tenant: string,
    input: Readonly<{ session: string; request: string; text: string; about: 'ending' | 'due' }>,
  ): Promise<'sent' | 'refused' | 'unknown'>
}

export type Since = Readonly<{ seen: readonly Seen[]; at: string }>
export interface LineHistory {
  /** What was said and changed after a place, and the place the history is at. `writes`: with what the agent wrote itself, which takes reading its calls. `after` null: from its beginning. */
  since(
    tenant: string,
    session: string,
    after: string | null,
    writes: boolean,
  ): Promise<LongRunRead<Since>>
  quote(
    tenant: string,
    session: string,
    places: Readonly<Partial<Record<ItemId, string>>>,
  ): Promise<Quotes>
}

export type CitedCall = Readonly<{ given: string; ref: string; paths: readonly string[] }>
export interface LineCalls {
  cited(
    tenant: string,
    session: string,
    refs: readonly string[],
    since: string,
  ): Promise<LongRunRead<readonly CitedCall[]>>
  /** Of these calls, the ones that are over: none of them can still bring an answer. It is asked as the work is about to end, when no call is waited for in front any more. */
  ended(
    tenant: string,
    session: string,
    calls: readonly string[],
  ): Promise<LongRunRead<readonly string[]>>
  /** Ends the wait of a call, which takes its card away. `closed`: it does not wait any more, whoever ended that. */
  stop(tenant: string, session: string, call: string): Promise<'closed' | 'unknown'>
}

export type LiftAllowed = Readonly<{ person: unknown }> | Readonly<{ call: string }>
export interface HandoffLift {
  /** Takes the limit off the handoffs of a line. Session checks for itself that a person allowed it. */
  lift(tenant: string, session: string, allowed: LiftAllowed): Promise<Lifted>
}
export interface LongRunNotices {
  stuck(
    tenant: string,
    input: Readonly<{ session: string; id: string; text: string; at: string }>,
  ): Promise<'settled' | 'unknown'>
}
export interface LongRunChanges {
  changed(tenant: string, session: string): void
}
export interface LongRunHints {
  wake(tenant: string): void
}
