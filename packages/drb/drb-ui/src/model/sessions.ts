/** A session a person can hand a DRB to, as the session interface names it. */
export type DrbSessionChoice = Readonly<{ session: string; label: string }>

export type DrbSessionListing =
  | Readonly<{ kind: 'listed'; sessions: readonly DrbSessionChoice[] }>
  | Readonly<{ kind: 'unavailable'; reason: string }>

/** What the assembly hands in for picking a session: only sessions that can take a DRB are listed, none is chosen by default. */
export interface DrbSessionPicker {
  list(tenant: string): Promise<DrbSessionListing>
}
