export type AimAt = Readonly<{
  principal: unknown
  tenant: string
  session: string
  operation: string
}>

export type AimEnd = Readonly<{ report: 'succeeded' | 'failed' | 'stopped'; reason: string }>

/** How an aim goes now. `end` null: it goes on. `handing`: the words that begin its next round are not in the session yet. `since`: the place in the history of a session its work began after; `after` null is the start of that history. */
export type AimNow = Readonly<{
  end: AimEnd | null
  handing: boolean
  since: Readonly<{ session: string; after: string | null }> | null
  deliverables: readonly string[]
}>

export type AimFound =
  | Readonly<{ kind: 'own'; aim: AimNow }>
  | Readonly<{ kind: 'another' }>
  | Readonly<{ kind: 'none' }>

export type AimCheck =
  | Readonly<{ kind: 'valid' }>
  | Readonly<{ kind: 'refused' | 'unavailable'; reason: string }>

/** `start` tells a round the setting itself opened from another; null when the setting was recalled. `taken`: an aim of somebody else goes on there. */
export type AimSet =
  | Readonly<{ kind: 'set'; start: string | null }>
  | Readonly<{ kind: 'taken' }>
  | Readonly<{ kind: 'refused'; reason: string }>
  | Readonly<{ kind: 'unknown' }>

/** What schedule asks of whoever can give the work of a session an aim, as schedule (`principal`). An aim is named by the operation that set it, and schedule does not know what it is made of: an instruction is handed over as it was written. */
export interface ScheduleAims {
  check(input: Readonly<{ tenant: string | null; instruction: unknown }>): Promise<AimCheck>
  /** The same operation again recalls the aim it set. `prior`: the Job of the period before, whose outcome the new work may build on. */
  set(
    input: AimAt &
      Readonly<{
        by: string
        instruction: unknown
        prior: Readonly<{ session: string; operation: string }> | null
      }>,
  ): Promise<AimSet>
  find(
    at: AimAt,
  ): Promise<Readonly<{ kind: 'read'; value: AimFound }> | Readonly<{ kind: 'unavailable' }>>
  /** `cancel`: whoever asked no longer wants it. `abort`: nothing will go on with it. Answers how it ended. */
  stop(
    at: AimAt & Readonly<{ how: 'cancel' | 'abort' }>,
  ): Promise<Readonly<{ kind: 'done'; end: AimEnd | null }> | Readonly<{ kind: 'unknown' }>>
  /** Whether a round that began with these inputs is the one the setting opened, and nothing else is in it. */
  opened(
    round: Readonly<{ tenant: string; session: string; start: string; inputs: readonly string[] }>,
  ): boolean
}
