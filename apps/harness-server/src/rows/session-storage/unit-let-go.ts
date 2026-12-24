import { unitsOf } from '@omne-harness/sqlite-provider/cordis'
import type { Context } from '@deepseek-ai/cordis'
import { sessionAtRest } from '@omne-harness/session-storage-sql/participants'
import type { DomainRef, SqlStorage } from '@omne-harness/sql-contract'
import { localityKey, type Locality } from '../../locality/index.ts'
import { announceToParent } from '../../parent-channel.ts'
import { sessionUnsettled } from './directory-reconcile.ts'
import type { OwnerDomains } from './owner-domains.ts'

type Named = Readonly<{ tenant: string; session: string }>

/** Whether the work of a session ended: nothing puts it in the pending index, by its snapshot or by an execution
 *  not settled. What cannot be read has not ended. */
export async function sessionWorkEnded(
  storage: SqlStorage,
  domain: DomainRef,
  { tenant, session }: Named,
  atRest: typeof sessionAtRest = sessionAtRest,
  unsettled: typeof sessionUnsettled = sessionUnsettled,
): Promise<boolean> {
  if ((await atRest(storage, domain, session)) !== true) return false
  return (await unsettled(storage, domain, tenant, session)) === false
}

/** In a worker: a session unit whose work ended and whose writer idled out is let go. What this process kept
 *  for it is dropped first; the daemon is told after. A session this process never looked up is not let go. */
export function bindUnitLetGo(
  ctx: Context,
  storage: SqlStorage,
  sessionOf: OwnerDomains['sessionOf'],
  tell: ((units: readonly string[]) => void) | null = process.send === undefined
    ? null
    : units => announceToParent({ announce: 'released', units }),
  ended: (
    storage: SqlStorage,
    domain: DomainRef,
    named: Named,
  ) => Promise<boolean> = sessionWorkEnded,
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
      if (named === undefined || !(await ended(storage, domain, named))) return false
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
