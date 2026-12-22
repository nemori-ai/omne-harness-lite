import { readTenantText } from '@omne-harness/public-contract'
import type { StateLabel } from '@omne-harness/ui-kit'
import type { CardsHub } from './cards-hub.ts'
import { groupOf, type Entry } from './cards-machine.ts'

/** Which sessions wait for the person and for what, as the cards held here say; by the tenant's text. */
export type SessionsWaiting = Readonly<{
  subscribe: (tenant: string, listener: () => void) => () => void
  states: (tenant: string) => ReadonlyMap<string, StateLabel>
}>

const NONE: ReadonlyMap<string, StateLabel> = new Map()

/** A question outranks a release: it needs the person's own words. */
export function waitingStates(entries: readonly Entry[]): ReadonlyMap<string, StateLabel> {
  const states = new Map<string, StateLabel>()
  for (const { item } of entries) {
    const session = groupOf(item)
    if (session === '' || states.get(session) === 'reply') continue
    states.set(session, item.card.question.kind === 'release' ? 'approval' : 'reply')
  }
  return states
}

export function sessionsWaitingOf(hub: CardsHub): SessionsWaiting {
  const held = new WeakMap<readonly Entry[], ReadonlyMap<string, StateLabel>>()
  return {
    subscribe: (tenant, listener) => {
      const owner = readTenantText(tenant)
      if (owner === undefined) return () => undefined
      const driver = hub.driver(owner)
      const stop = driver.subscribe(listener)
      const release = driver.retain()
      return () => {
        stop()
        release()
      }
    },
    states: tenant => {
      const owner = readTenantText(tenant)
      if (owner === undefined) return NONE
      const { entries } = hub.driver(owner).getState()
      const known = held.get(entries)
      if (known !== undefined) return known
      const states = waitingStates(entries)
      held.set(entries, states)
      return states
    },
  }
}
