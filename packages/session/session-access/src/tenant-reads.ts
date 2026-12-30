import type { LoginIdentity } from '@omne-harness/access-cordis-contract'
import type { SessionId } from '@omne-harness/session-contract'
import { readCall, UNAVAILABLE, type Answer, type Body } from './answers.ts'
import { listArchivedSessions, listSessions, type ListingPorts } from './archive.ts'
import { rewordSearch, searchHistory, type SearchPorts } from './search-history.ts'

type Call = Readonly<{ principal: LoginIdentity }>

type DefaultsPorts = Pick<ListingPorts, 'principalFor'> &
  Readonly<{ defaultDefinition: () => string | undefined }>

/** What a creation that names nothing takes, told to a login the tenant admits. */
async function readSessionDefaults(
  ports: DefaultsPorts,
  login: LoginIdentity,
  body: Body<'read-session-defaults'>,
): Promise<Answer<'read-session-defaults'>> {
  const issued = await ports.principalFor(login, body.tenant)
  if ('outcome' in issued) return issued
  return { outcome: 'succeeded', body: { definition: ports.defaultDefinition() ?? null } }
}

/** Where a session belongs, as the list places it, for a login the tenant admits. */
async function readSessionPlace(
  ports: Pick<ListingPorts, 'principalFor' | 'listing'>,
  login: LoginIdentity,
  body: Body<'read-session-place'>,
): Promise<Answer<'read-session-place'>> {
  const issued = await ports.principalFor(login, body.tenant)
  if ('outcome' in issued) return issued
  const listing = ports.listing()
  if (listing === undefined) return UNAVAILABLE
  const session = body.session as SessionId
  const placed = await readCall(() =>
    listing.place({ principal: issued.principal, tenant: body.tenant, session }),
  )
  if (placed === 'basis-unavailable') return UNAVAILABLE
  return 'ok' in placed ? { outcome: 'succeeded', body: placed.ok } : { outcome: placed.refused }
}

/** The reads over a whole tenant as handlers of the contribution. */
export function tenantReadOperations(ports: ListingPorts & SearchPorts & DefaultsPorts) {
  return {
    'read-session-defaults': (call: Call, body: Body<'read-session-defaults'>) =>
      readSessionDefaults(ports, call.principal, body),
    'read-session-place': (call: Call, body: Body<'read-session-place'>) =>
      readSessionPlace(ports, call.principal, body),
    'search-history': (call: Call, body: Body<'search-history'>) =>
      searchHistory(ports, call.principal, body),
    'reword-search': (call: Call, body: Body<'reword-search'>) =>
      rewordSearch(ports, call.principal, body),
    'list-sessions': (call: Call, body: Body<'list-sessions'>) =>
      listSessions(ports, call.principal, body),
    'list-archived-sessions': (call: Call, body: Body<'list-archived-sessions'>) =>
      listArchivedSessions(ports, call.principal, body),
  }
}
