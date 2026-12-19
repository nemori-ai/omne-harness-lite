import type { LoginIdentity } from '@omne-harness/access-cordis-contract'
import type { Answer, Body } from './answers.ts'
import { listArchivedSessions, listSessions, type ListingPorts } from './archive.ts'
import type { SessionAccessSettings } from './ports.ts'
import { searchHistory, type SearchPorts } from './search-history.ts'

type Call = Readonly<{ principal: LoginIdentity }>

type DefaultsPorts = Pick<ListingPorts, 'principalFor'> &
  Readonly<{ settings: Pick<SessionAccessSettings, 'defaultDefinition'> }>

/** What a creation that names nothing takes, told to a login the tenant admits. */
async function readSessionDefaults(
  ports: DefaultsPorts,
  login: LoginIdentity,
  body: Body<'read-session-defaults'>,
): Promise<Answer<'read-session-defaults'>> {
  const issued = await ports.principalFor(login, body.tenant)
  if ('outcome' in issued) return issued
  return { outcome: 'succeeded', body: { definition: ports.settings.defaultDefinition ?? null } }
}

/** The reads over a whole tenant as handlers of the contribution. */
export function tenantReadOperations(ports: ListingPorts & SearchPorts & DefaultsPorts) {
  return {
    'read-session-defaults': (call: Call, body: Body<'read-session-defaults'>) =>
      readSessionDefaults(ports, call.principal, body),
    'search-history': (call: Call, body: Body<'search-history'>) =>
      searchHistory(ports, call.principal, body),
    'list-sessions': (call: Call, body: Body<'list-sessions'>) =>
      listSessions(ports, call.principal, body),
    'list-archived-sessions': (call: Call, body: Body<'list-archived-sessions'>) =>
      listArchivedSessions(ports, call.principal, body),
  }
}
