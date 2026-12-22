import type { StateLabel } from '@omne-harness/ui-kit'

/** What another module provides: the sessions that wait for the person, each with the state its row ends with. */
export type SessionsWaiting = Readonly<{
  subscribe: (tenant: string, listener: () => void) => () => void
  states: (tenant: string) => ReadonlyMap<string, StateLabel>
}>
