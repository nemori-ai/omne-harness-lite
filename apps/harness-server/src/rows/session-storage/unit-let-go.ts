import type { Context } from '@deepseek-ai/cordis'
import { sessionAtRest } from '@omne-harness/session-storage-sql/participants'
import type { DomainRef, LetUnitGo, SqlStorage } from '@omne-harness/sql-contract'
import { localityKey, type Locality } from '../../locality/index.ts'
import { announceToParent } from '../../parent-channel.ts'

const PREFIX = 'session/'

/** The tenant text and session of `session/<tenant>/<session>`; a domain named by its digest says neither. */
export function sessionOfDomain(
  domain: DomainRef,
): Readonly<{ tenant: string; session: string }> | undefined {
  const name = domain.transactionDomain
  if (domain.scope.kind !== 'tenant' || !name.startsWith(PREFIX)) return undefined
  const at = name.lastIndexOf('/')
  const tenant = name.slice(PREFIX.length, at)
  return tenant === domain.scope.tenant ? { tenant, session: name.slice(at + 1) } : undefined
}

/** In a worker: a session unit whose work ended and whose writer idled out is let go. What this process kept
 *  for it is dropped first; the daemon is told after, so its next call is placed by the load of that moment. */
export function bindUnitLetGo(
  ctx: Context,
  storage: SqlStorage,
  tell: ((units: readonly string[]) => void) | null = process.send === undefined
    ? null
    : units => announceToParent({ announce: 'released', units }),
): void {
  const { letGo } = storage as { letGo?: LetUnitGo }
  if (letGo === undefined) return
  const off = letGo({
    may: async domain => {
      const named = sessionOfDomain(domain)
      if (named === undefined || (await sessionAtRest(storage, domain, named.session)) !== true)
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
