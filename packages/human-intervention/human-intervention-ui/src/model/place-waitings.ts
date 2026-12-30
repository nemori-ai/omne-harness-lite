import { readTenantText } from '@omne-harness/public-contract'
import type { CardsHub } from './cards-hub.ts'
import { groupOf, type Entry, type State } from './cards-machine.ts'

/** The cards of one place, as the page that shows them in blocks is told of them. */
export type PlaceCardsTold = Readonly<{
  place: string | null
  count: number
  at: number
  line: string
}>

export type CardsWaiting =
  | Readonly<{ kind: 'reading' }>
  | Readonly<{ kind: 'read'; places: readonly PlaceCardsTold[] }>
  | Readonly<{
      kind: 'unreadable'
      why: string
      again: () => void
      places: readonly PlaceCardsTold[]
    }>

type Item = Entry['item']
const asked = ({ askedAt }: Item): number => (askedAt === undefined ? 0 : Date.parse(askedAt))
export const placeOf = (group: string): string | null => (group === '' ? null : group)
export const groupAt = (place: string | null): string => place ?? ''

/** The places that still have something on their paper; one all answered counts none, and leaves with its paper. */
export function placesWaiting(state: State): readonly PlaceCardsTold[] {
  const waiting = state.entries.map(({ item }) => item)
  const left = [...state.closed, ...state.recorded].map(({ item }) => item)
  const all = [...waiting, ...left]
  return [...new Set(all.map(groupOf))].map(group => {
    const own = all.filter(item => groupOf(item) === group)
    return {
      place: placeOf(group),
      count: waiting.filter(item => groupOf(item) === group).length,
      at: Math.max(...own.map(asked)),
      line: own[0]?.card.question.title ?? '',
    }
  })
}

export type PlaceWaitings = Readonly<{
  subscribe: (tenant: string, listener: () => void) => () => void
  waiting: (tenant: string) => CardsWaiting
}>

const NOTHING: CardsWaiting = { kind: 'read', places: [] }

/** What waits in each place, read off the cards held here: no request of its own. */
export function placeWaitingsOf(hub: CardsHub): PlaceWaitings {
  const told = (driver: ReturnType<CardsHub['driver']>): CardsWaiting => {
    const state = driver.getState()
    const { read } = state
    if (read.kind === 'never' || (read.kind === 'reading' && read.token === 1))
      return { kind: 'reading' }
    const places = placesWaiting(state)
    return read.kind === 'failed'
      ? {
          kind: 'unreadable',
          why: `要你决定的事读不出来：${read.notice.text}`,
          again: () => driver.readList(),
          places,
        }
      : { kind: 'read', places }
  }
  return {
    subscribe(tenant, listener) {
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
    waiting(tenant) {
      const owner = readTenantText(tenant)
      return owner === undefined ? NOTHING : told(hub.driver(owner))
    },
  }
}
