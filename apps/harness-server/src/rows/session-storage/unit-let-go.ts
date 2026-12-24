import { unitsOf } from '@omne-harness/sqlite-provider/cordis'
import type { Context } from '@deepseek-ai/cordis'
import { sessionAtRest } from '@omne-harness/session-storage-sql/participants'
import { sessionDomainOf, type DomainRef, type SqlStorage } from '@omne-harness/sql-contract'
import { THREAD_IDLE_MS } from '../../local/operator-defaults.ts'
import { localityKey, type Locality } from '../../locality/index.ts'
import { announceToParent } from '../../parent-channel.ts'
import { unitNamed } from '../../route-request.ts'
import { unitActivity, unitKeyOf } from '../../unit-activity.ts'
import { UNIT_WATCHING_KEY, unitWatchingOf, type UnitWatching } from '../../unit-gate.ts'
import type { OwnerDomains } from './owner-domains.ts'
import { sessionUnitHeld } from './unit-holds.ts'

const tellsDaemon =
  process.send === undefined
    ? null
    : (units: readonly string[]): void => {
        for (const unit of units) unitActivity.left(unit)
        announceToParent({ announce: 'released', units })
      }

/** A session unit whose work ended is let go once its writer idled out and nobody watches it, or when the daemon asks:
 *  what this process kept for it goes first, the daemon is told last. One never looked up here is not let go. */
export function bindUnitLetGo(
  ctx: Context,
  storage: SqlStorage,
  sessionOf: OwnerDomains['sessionOf'],
  tell: ((units: readonly string[]) => void) | null = tellsDaemon,
  atRest: typeof sessionAtRest = sessionAtRest,
): void {
  const { letGo } = unitsOf(storage)
  const sessionOfDomain = (domain: DomainRef) => {
    const named = sessionOf(domain.transactionDomain)
    return domain.scope.kind === 'tenant' && named?.tenant === domain.scope.tenant
      ? named
      : undefined
  }
  const off = letGo({
    staysWhenIdle: domain => {
      const named = sessionOfDomain(domain)
      const unit = named === undefined ? undefined : unitKeyOf(named.tenant, named.session)
      return unit !== undefined && unitWatchingOf(ctx)?.watched(unit) === true
    },
    may: async domain => {
      const named = sessionOfDomain(domain)
      if (
        named === undefined ||
        sessionUnitHeld(named) ||
        (await atRest(storage, domain, named.session)) !== true
      )
        return false
      const locality = ctx.get(localityKey, false) as Locality | undefined
      locality?.dropUnit({ kind: 'session', tenant: named.tenant, session: named.session })
      return true
    },
    gone: domain => {
      const named = sessionOfDomain(domain)
      if (named !== undefined) tell?.([`${named.tenant.toLowerCase()}/${named.session}`])
    },
  })
  ctx.effect(() => off, 'session-storage.let-go')
}

/** A watched unit outlives the idling of its writer, and no writer idles out again to let it go: it is asked to leave
 *  once nobody watched it for as long as a writer idles. */
export function letGoOnceUnwatched(
  ctx: Context,
  storage: SqlStorage,
  idleMs: number = THREAD_IDLE_MS,
): void {
  const { leaveNow } = unitsOf(storage)
  ctx.inject([UNIT_WATCHING_KEY], function unitUnwatched(child) {
    const watching = child.get(UNIT_WATCHING_KEY) as UnitWatching
    const waiting = new Map<string, NodeJS.Timeout>()
    const off = watching.onUnwatched(unit => {
      clearTimeout(waiting.get(unit))
      const timer = setTimeout(() => {
        waiting.delete(unit)
        const named = watching.watched(unit) ? undefined : unitNamed(unit)
        if (named === undefined) return
        const { tenant, session } = named
        const transactionDomain = sessionDomainOf(tenant, session)
        void leaveNow({ scope: { kind: 'tenant', tenant }, transactionDomain }).catch(() => false)
      }, idleMs)
      waiting.set(unit, timer.unref())
    })
    child.effect(
      () => () => {
        off()
        for (const timer of waiting.values()) clearTimeout(timer)
      },
      'session-storage.unwatched',
    )
  })
}

export function letUnitsGo(
  ctx: Context,
  storage: SqlStorage,
  sessionOf: OwnerDomains['sessionOf'],
): void {
  bindUnitLetGo(ctx, storage, sessionOf)
  letGoOnceUnwatched(ctx, storage)
}
