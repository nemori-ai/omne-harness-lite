import { Service, type Context } from '@deepseek-ai/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { createSessionTelemetry } from '@omne-harness/session'
import { sessionInputSourcesKey } from '@omne-harness/session-cordis-contract/cordis'
import { principalIssuerKey } from '@omne-harness/identity/cordis'
import {
  SessionProvider,
  createSessionProviderPlugin,
  type SessionProviderConfig,
} from '@omne-harness/session-cordis/cordis'
import {
  SessionTenantSourceService,
  sessionAccessCheckKey,
  sessionContinuityKey,
  sessionDelegatedTransactionsKey,
  sessionKey,
  sessionPrincipalsKey,
  sessionTenantsKey,
  sessionWorkPrincipalsKey,
  workLinesKey,
  type SessionTenantSource,
} from '@omne-harness/session-cordis-contract/cordis'
import type { TenantDomains } from '@omne-harness/sql-contract'
import { tenantDomainsKey } from '@omne-harness/sql-contract/cordis'
import { telemetryKey } from '@omne-harness/telemetry-cordis-contract/cordis'
import { CONTINUITY_HANDOFF_PRINCIPAL_KEY } from '../../entry/continuity-handoff-principal.ts'
import { TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY } from '../../entry/tenant-domain-scanner.ts'
import { defineRow, S0_ASSEMBLY_LIFECYCLE_KEY } from '../../row.ts'
import type { LifecycleHandle } from '../../types.ts'
import { SESSION_CONTINUITY_HANDOFF_COMPONENT } from '../authorization/grants.ts'
import { installRowGrant } from '../authorization/row-grants.ts'
import { processInstance } from '../telemetry/instance.ts'
import { UNIT_OPEN_RUN_KEY, UNIT_PAUSE_KEY } from '../../unit-gate.ts'
import { answerCascadeControls, cascadeRelayOver } from './cascade-relay.ts'
import { openRunReaderOf, pausedRunEndOf } from './paused-run.ts'
import { SessionContinuityProvider } from './continuity.ts'
import { WorkLinesProvider } from './work-lines.ts'
import {
  SESSION_HANDOFF_SOURCE_DECLARATION,
  createContinuityHandoffPort,
  offerSuccessorAdmission,
} from './continuity-handoff.ts'

type Registered = Pick<LifecycleHandle, 'phase' | 'row' | 'start' | 'stop'>

function collector(sink: { handle?: Registered }) {
  return class HandleCollector extends Service {
    constructor(ctx: Context) {
      super(ctx, S0_ASSEMBLY_LIFECYCLE_KEY)
    }
    register(handle: Registered): void {
      sink.handle = handle
    }
  }
}

export function deployedTenants(
  directory: TenantDomains<unknown>,
  scanner: unknown,
): SessionTenantSource['enumerate'] {
  return async () => {
    const listing = await directory.enumerate({ principal: scanner })
    if (listing.kind === 'denied')
      return { failure: { kind: 'denied', diagnostic: 'the scanner may not enumerate tenants' } }
    if (listing.kind === 'unavailable')
      return { failure: { kind: 'unavailable', diagnostic: listing.diagnostic } }
    const tenants: TenantId[] = []
    for (const entry of listing.entries) {
      const parsed = tenantCodec.parse(entry.tenant)
      if (!parsed.ok)
        return {
          failure: { kind: 'unavailable', diagnostic: 'a directory entry names no tenant' },
        }
      tenants.push(parsed.value)
    }
    return { ok: tenants }
  }
}

function tenantSource(enumerate: SessionTenantSource['enumerate']) {
  return class DeployedTenants extends SessionTenantSourceService {
    readonly enumerate = enumerate
  }
}

export const sessionProviderRealRow = defineRow({
  row: 'session-provider',
  implementation: 'real',
  swap: { way: 'restart', why: "the one writer of each session's log" },
  manifest: {
    provides: [sessionKey, sessionContinuityKey, workLinesKey],
    injects: [
      sessionAccessCheckKey,
      sessionDelegatedTransactionsKey,
      sessionPrincipalsKey,
      sessionWorkPrincipalsKey,
      principalIssuerKey,
      telemetryKey,
      tenantDomainsKey,
      TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY,
      CONTINUITY_HANDOFF_PRINCIPAL_KEY,
    ],
    sameProviderGroup: null,
  },
  contracts: { [sessionContinuityKey]: `${sessionContinuityKey}/1` },
  forExternalRows: [sessionContinuityKey],
  lifecycle: { kind: 'body', phase: 'business' },
  Config: SessionProvider.Config,
  async body(ctx, config) {
    installRowGrant(ctx, SESSION_CONTINUITY_HANDOFF_COMPONENT)
    ctx.inject([sessionInputSourcesKey], child => {
      child[sessionInputSourcesKey].register(SESSION_HANDOFF_SOURCE_DECLARATION)
    })
    const telemetry = createSessionTelemetry(ctx.telemetry, { instance: processInstance })
    const sink: { handle?: Registered } = {}
    const directory = ctx.get(tenantDomainsKey) as TenantDomains<unknown>
    const scanner: unknown = ctx.get(TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY)
    const handoff: unknown = ctx.get(CONTINUITY_HANDOFF_PRINCIPAL_KEY)
    const scope = ctx.isolate(S0_ASSEMBLY_LIFECYCLE_KEY).isolate(sessionTenantsKey)
    const handing = createContinuityHandoffPort(ctx, { system: handoff })
    offerSuccessorAdmission(ctx, handing.admits)
    const Plugin = createSessionProviderPlugin({
      measure: telemetry.measure,
      diagnose: telemetry.diagnose,
      relay: cascadeRelayOver(answerCascadeControls(scope)),
      continuityHandoff: handing,
    })
    await scope.plugin(collector(sink))
    await scope.plugin(tenantSource(deployedTenants(directory, scanner)))
    await scope.plugin(Plugin, config as SessionProviderConfig | undefined)
    ctx.plugin(SessionContinuityProvider)
    ctx.plugin(WorkLinesProvider)
    if (sink.handle === undefined)
      throw new Error('the session provider registered no shutdown handle')
    ctx.provide(UNIT_PAUSE_KEY, pausedRunEndOf(ctx))
    ctx.provide(UNIT_OPEN_RUN_KEY, openRunReaderOf(ctx))
    return {
      start: async () => {
        await sink.handle?.start?.()
      },
      stop: deadline => {
        const live = sink.handle
        return live === undefined
          ? Promise.resolve({ kind: 'settled' as const })
          : live.stop(deadline)
      },
    }
  },
})
