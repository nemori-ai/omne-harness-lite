import type {
  AccessContribution,
  LoginIdentity,
  Principal,
} from '@omne-harness/access-cordis-contract'
import type { LockAt, PersonDesktop, PersonUse } from '@omne-harness/computer-contract'
import type { ComputerProtocol } from '@omne-harness/computer-protocol'
import type { TenantId } from '@omne-harness/legal-identity'
import { inputOf } from './inputs.ts'
import type { DesktopPeople, HandoffCards, Reach, WindowPlaces, WindowSessions } from './ports.ts'

export const UNAVAILABLE = Object.freeze({ outcome: 'basis-unavailable' as const })
export const DENIED = Object.freeze({ outcome: 'denied' as const })
const UNKNOWN = Object.freeze({ outcome: 'unknown' as const })
const EMPTY = Object.freeze({})
export const DONE = Object.freeze({ outcome: 'succeeded' as const, body: EMPTY })
const NOT_FOUND = Object.freeze({ outcome: 'not-found' as const, body: EMPTY })
const conflict = <const R extends string>(reason: R) =>
  ({ outcome: 'conflict', body: { reason } }) as const

type Operations = AccessContribution<ComputerProtocol>['operations']
type OfWindows = Exclude<keyof Operations, 'read-keep-out' | 'list-ways-off' | 'reopen-way'>
export type Ready = Readonly<{ principal: Principal; people: DesktopPeople }>
export type WindowsInput = Readonly<{
  prepare: (
    login: LoginIdentity,
    tenant: TenantId,
  ) => Promise<Ready | typeof UNAVAILABLE | typeof DENIED>
  sessions: () => WindowSessions | undefined
  cards: () => HandoffCards | undefined
}>

/** After a call that threw nobody knows whether it was done. */
export async function reached<T>(ask: () => Promise<Reach<T>>): Promise<Reach<T>> {
  try {
    return await ask()
  } catch {
    return { kind: 'unknown' }
  }
}

/** What a change came to that was not done; undefined when it was. */
export function undone<T>(reach: Reach<T>) {
  if (reach.kind !== 'answered') return reach.kind === 'unknown' ? UNKNOWN : UNAVAILABLE
  if (reach.answer.kind === 'given') return undefined
  const { refusal } = reach.answer
  if (refusal.why === 'closed') return NOT_FOUND
  const foreign = refusal.why === 'away' && refusal.because === 'another-tenant'
  return foreign ? conflict('another-tenant') : UNAVAILABLE
}

/** Those whose session is told, each with it, and how many are of a session nobody can tell. */
function listed(
  all: PersonDesktop['windows'],
  places: Extract<WindowPlaces, { kind: 'placed' }>['of'],
) {
  const placed = all.map(({ scope, ...window }) => ({ window, place: places.get(scope) }))
  return {
    windows: placed.flatMap(({ window, place }) => {
      if (typeof place !== 'object') return []
      const { session, title } = place
      return [{ ...window, session, ...(title ? { agent: title } : {}) }]
    }),
    unplaced: placed.filter(({ place = 'unknown' }) => place === 'unknown').length,
  }
}

export function windowOperations(input: WindowsInput): Pick<Operations, OfWindows> {
  async function changing(
    login: LoginIdentity,
    tenant: TenantId,
    change: (people: DesktopPeople) => Promise<Reach<null>>,
  ) {
    const ready = await input.prepare(login, tenant)
    if ('outcome' in ready) return ready
    return undone(await reached(() => change(ready.people))) ?? DONE
  }
  const locking =
    (does: 'lock' | 'unlock') => (login: LoginIdentity, tenant: TenantId, at: LockAt) =>
      changing(login, tenant, people => people[does](tenant, at))
  const [lock, unlock] = [locking('lock'), locking('unlock')]

  return {
    async 'list-windows'(call, { tenant, session }) {
      const ready = await input.prepare(call.principal, tenant)
      if ('outcome' in ready) return ready
      const reach = await reached(() => ready.people.windows(tenant))
      if (reach.kind !== 'answered' || reach.answer.kind !== 'given') return UNAVAILABLE
      const { locked, windows: all } = reach.answer.value
      const scopes = [...new Set(all.map(({ scope }) => scope))]
      const places = await input
        .sessions()
        ?.placesOf(ready.principal, tenant, session, scopes)
        .catch(() => undefined)
      if (places?.kind === 'denied') return DENIED
      if (places?.kind !== 'placed') return UNAVAILABLE
      return { outcome: 'succeeded', body: { locked, ...listed(all, places.of) } }
    },
    async 'read-window'(call, { tenant, window }) {
      const ready = await input.prepare(call.principal, tenant)
      if ('outcome' in ready) return ready
      const reach = await reached(() => ready.people.windows(tenant))
      if (reach.kind !== 'answered' || reach.answer.kind !== 'given') return UNAVAILABLE
      const seen = reach.answer.value.windows.find(one => one.window === window)
      if (seen === undefined) return NOT_FOUND
      const { scope, ...view } = seen
      const session = await input
        .sessions()
        ?.openerOf(tenant, scope)
        .catch(() => undefined)
      return session === undefined
        ? UNAVAILABLE
        : { outcome: 'succeeded', body: { ...view, session } }
    },
    'take-window': (call, { tenant, window }) =>
      changing(call.principal, tenant, async people =>
        people.take(tenant, window, await people.returnAfterMs(tenant)),
      ),
    async 'use-window'(call, { tenant, window, by, number, inputs }) {
      const ready = await input.prepare(call.principal, tenant)
      if ('outcome' in ready) return ready
      const batch = { by, number, inputs: inputs.map(inputOf) }
      const reach = await reached(() => ready.people.use(tenant, window, batch))
      const not = undone(reach)
      if (not !== undefined) return not
      const { value } = (reach as { answer: { value: PersonUse } }).answer
      return value === 'done' ? DONE : conflict(value)
    },
    'lock-window': (call, { tenant, window }) => lock(call.principal, tenant, { window }),
    'unlock-window': (call, { tenant, window }) => unlock(call.principal, tenant, { window }),
    'lock-app': (call, { tenant, app }) => lock(call.principal, tenant, { app }),
    'unlock-app': (call, { tenant, app }) => unlock(call.principal, tenant, { app }),
    async 'return-window'(call, { tenant, window, did }) {
      const ready = await input.prepare(call.principal, tenant)
      if ('outcome' in ready) return ready
      const { people, principal } = ready
      const reach = await reached(() => people.giveBack(tenant, window, did))
      const not = undone(reach)
      if (not !== undefined) return not
      const back = (reach as { answer: { value: { token: string; did: typeof did } | null } })
        .answer.value
      if (back === null) return DONE
      // The window is back already; asked for again, the same card is answered again.
      const said = await input
        .cards()
        ?.answer(principal, tenant, back.token, back.did)
        .catch(() => 'unknown' as const)
      if (said === 'waits') return conflict('card-waits')
      if (said === undefined || said === 'unknown') return UNKNOWN
      const heard = said === 'answered'
      const told = await reached(() => people.replied(tenant, { window, token: back.token, heard }))
      return undone(told) ?? DONE
    },
  }
}
