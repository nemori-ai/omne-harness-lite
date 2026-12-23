import { unitsOf } from '@omne-harness/sqlite-provider/cordis'
import type { Context } from '@deepseek-ai/cordis'
import { sessionAtRest } from '@omne-harness/session-storage-sql/participants'
import type { DomainRef, SqlStorage } from '@omne-harness/sql-contract'
import { localityKey, type Locality } from '../../locality/index.ts'
import { announceToParent } from '../../parent-channel.ts'
import type { OwnerDomains } from './owner-domains.ts'
import { sessionUnitHeld } from './unit-holds.ts'

/** In a worker: a session unit whose work ended and whose writer idled out is let go. What this process kept
 *  for it is dropped first; the daemon is told after. A session this process never looked up is not let go,
 *  and neither is one that work of this process still holds. */
export function bindUnitLetGo(
  ctx: Context,
  storage: SqlStorage,
  sessionOf: OwnerDomains['sessionOf'],
  tell: ((units: readonly string[]) => void) | null = process.send === undefined
    ? null
    : units => announceToParent({ announce: 'released', units }),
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
