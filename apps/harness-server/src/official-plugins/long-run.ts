import type { Context } from '@deepseek-ai/cordis'
import { longRunPlugin, type LongRunHost } from '@omne-harness/long-run-plugin/cordis'
import { principalIssuerKey } from '@omne-harness/identity/cordis'
import { filesInNews } from '@omne-harness/session-adapters'
import { unlimitedHandoffsItem } from '@omne-harness/session-adapters/cordis'
import {
  deriveSessionOperation,
  onceAuthorizationOf,
  type ReleasedCall,
  type SessionId,
} from '@omne-harness/session-contract'
import { sessionKey } from '@omne-harness/session-cordis-contract/cordis'
import {
  storageKey,
  tenantDomainLookupKey,
  tenantDomainsKey,
} from '@omne-harness/sql-contract/cordis'
import { officialPrincipalsKey } from '../entry/official-principals.ts'
import { TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY } from '../entry/tenant-domain-scanner.ts'
import { sessionWorkReaderOf } from '../entry/tool-requests.ts'
import { localityKey } from '../locality/index.ts'
import { onceTarget } from '../rows/authorization/authorization-facts.ts'
import { tenantIndependentSettingsKey } from '../rows/governance/independent-settings-service.ts'
import { handoffsLiftedReader } from '../rows/session-handoffs/index.ts'
import { SYSTEM_EXTENSIONS_KEY } from '../rows/system-extensions/index.ts'
import { pluginHost } from './host.ts'

const shared = pluginHost('long-run')
const ON = { kind: 'boolean', value: true } as const

/** Asks Session to take the limit off the handoffs on a call a person released. Session looks for itself whether they did; then what the tenant set may still hold the limit. */
async function lift(
  ctx: Context,
  { tenant, session, call }: Parameters<LongRunHost['lift']>[1],
): ReturnType<LongRunHost['lift']> {
  const at = { tenant, session: session as SessionId }
  const issued = await shared.workPrincipals(ctx)?.forSession({ actor: 'maintainer', ...at })
  if (issued === undefined || !('ok' in issued)) return 'unknown'
  const access = { principal: issued.ok, ...at }
  const readWork = sessionWorkReaderOf(ctx)
  const isLifted = handoffsLiftedReader(() => ctx.get(tenantIndependentSettingsKey, false))
  const before = await readWork(access)
  if (before === undefined || 'failure' in before) return 'unknown'
  if ((await isLifted(access, before.ok)) === true) return 'lifted'
  const named = JSON.parse(call) as ReleasedCall
  const { authorizations } = before.ok
  // A call that Tools carried was released under the action of the agent, which the call itself cannot name.
  const released =
    onceAuthorizationOf(authorizations, named.consumer) ??
    authorizations.once.find(({ target }) => target === named.target)
  if (released === undefined) return 'refused'
  const allowedBy = { consumer: released.consumer, target: named.target }
  const intake = ctx.intercept(sessionKey, { caller: 'intake' }).get(sessionKey, false)
  const written = await intake?.management.change({
    ...access,
    operation: deriveSessionOperation({
      kind: 'authorization',
      session: at.session,
      card: released.source,
      decision: {
        ...released.source,
        record: `${released.source.record}/${unlimitedHandoffsItem}`,
      },
    }),
    declaration: {
      kind: 'declaration',
      item: unlimitedHandoffsItem,
      value: ON,
      basis: released.source,
      allowedBy,
    },
  })
  if (written === undefined) return 'unknown'
  if ('failure' in written) return written.failure.kind === 'denied' ? 'refused' : 'unknown'
  const after = await readWork(access)
  if (after === undefined || 'failure' in after) return 'unknown'
  const now = await isLifted(access, after.ok)
  if (now === null) return 'unknown'
  return now ? 'lifted' : 'locked'
}

/** What long runs ask of the application, answered by what the rows of the release provide. */
export const longRunHost: LongRunHost = {
  ...shared,
  needs: [
    localityKey,
    storageKey,
    tenantDomainLookupKey,
    tenantDomainsKey,
    TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY,
    principalIssuerKey,
    officialPrincipalsKey,
    SYSTEM_EXTENSIONS_KEY,
  ],
  changedIn: filesInNews,
  releasedBy({ request }) {
    const { owner, work, position } = request.consumer
    const target = onceTarget(request.availability.definition.adoption)
    return JSON.stringify({ consumer: { owner, work, position }, target } satisfies ReleasedCall)
  },
  lift,
}

export const longRun = longRunPlugin(longRunHost)
