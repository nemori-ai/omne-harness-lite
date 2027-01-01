import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import type { DrbServices } from '@omne-harness/drb-contract'
import { drbKey, drbPortsKey, type DrbPortsService } from '@omne-harness/drb-cordis-contract/cordis'
import { scheduleCarriersKey } from '@omne-harness/schedule-cordis-contract/cordis'
import type { SessionDirectory } from '@omne-harness/session-contract'
import {
  sessionInputSourcesKey,
  sessionKey,
  sessionWorkPrincipalsKey,
  type SessionInputSourcesService,
  type SessionService,
} from '@omne-harness/session-cordis-contract/cordis'
import { DRB_PRINCIPAL_KEY } from '../../entry/drb-principal.ts'
import { sessionWorkReaderOf } from '../../entry/tool-requests.ts'
import { sessionWorkingDirectoryKey } from '../session-ad03/working-directory.ts'
import { workPortOf } from '../session-provider/work-port.ts'
import { defineRow } from '../../row.ts'
import { DRB_COMPONENT } from '../authorization/grants.ts'
import { installRowGrant } from '../authorization/row-grants.ts'
import { coordinatorPrincipalsOf } from '../session-adapters/coordinator.ts'
import { sessionConsumers, type ConsumerReads } from './consumers.ts'
import { followAttached } from './attached-change.ts'
import { answerDrbConsumers, sessionSide, type SessionSidePorts } from './session-side.ts'
import { mayLeave, OUTBOUND_GATE_KEY, outboundGateOf, scopeOfTenant } from '../../outbound-gate.ts'
import { drbHandoffSource, drbHandoffs } from './handoffs.ts'
import { DRB_ARCHIVE, drbArchiveCarrier } from './archive.ts'
import { archiveAuthorOf } from './archive-author.ts'
import { jobContentOf, scheduleViewOf } from './archive-content.ts'
import {
  createPersonArrivals,
  createPersonCalls,
  createTenantCalls,
  personCallReceiver,
  type PersonCallPorts,
} from './person-calls.ts'
import { drbProgramCalls } from './program-calls.ts'
import { followReach } from './reach.ts'
import { drbTargets, ownDirectories } from './targets.ts'
import { workspaceTargets } from '../session-access/workspace-targets.ts'
import { releaseOf } from '../../entry/tool-release.ts'
import { tenantCallsEntry, tenantCallsKey, TenantCallsService } from './tenant-calls-service.ts'
import { toolSettingReadsOf } from '../tool-host/setting-reads.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { PERSON_CALL_CONSUMER } from '../tool-runtime/person-call.ts'
import {
  toolCatalogKey,
  toolRuntimeKey,
  type ToolRuntimeService,
} from '@omne-harness/tool-cordis-contract/cordis'

export const drbSessionConfig = z.strictObject({})

function sessionPorts(ctx: Context): SessionSidePorts {
  // A selection asked by DRB enters the session as a person's does: through intake.
  const intake = ctx.intercept(sessionKey, { caller: 'intake' })
  const sessions = () => intake.get(sessionKey, false) as SessionService | undefined
  const readWork = sessionWorkReaderOf(ctx)
  const pass = outboundGateOf(ctx)
  return {
    async principalOf(tenant, session) {
      if (ctx.get(sessionWorkPrincipalsKey, false) === undefined) return undefined
      return coordinatorPrincipalsOf(ctx)({ tenant, session })
    },
    readWork,
    management: () => sessions()?.management,
    queryOperation: () => sessions()?.work.queryOperation,
    held: async ({ principal, tenant }, snapshot) =>
      ctx.get(sessionWorkingDirectoryKey, false)?.held({ principal, tenant, snapshot }),
    onDisk: tenant => mayLeave(pass, scopeOfTenant(tenant)),
  }
}

/** Session read the way DRB's consumers port reads it, each service taken at each read. */
function consumerReads(ctx: Context, system: unknown): ConsumerReads {
  const reader = ctx.intercept(sessionKey, { caller: 'reader' })
  const ports = sessionPorts(ctx)
  return {
    system,
    session: sessionSide(ports, answerDrbConsumers(ctx, ports)),
    targets: drbTargets(ctx),
    workspaces: () => workspaceTargets(ctx),
    directory: () =>
      (reader.get(sessionKey, false) as SessionService | undefined)?.directory as
        | SessionDirectory<unknown>
        | undefined,
  }
}

/** The side of sessions that knows DRB: it attaches DRB's consumers port while DRB's ports are there.
 * The DRB targets that session access and the step use read DRB at each call (`targets.ts`). */
export const drbSessionRow = defineRow({
  row: 'drb-session',
  implementation: 'real',
  swap: 'implementation',
  manifest: {
    provides: [tenantCallsKey],
    injects: [DRB_PRINCIPAL_KEY, OUTBOUND_GATE_KEY],
    sameProviderGroup: null,
  },
  contracts: { [tenantCallsKey]: `${tenantCallsKey}/1` },
  entries: [tenantCallsEntry],
  lifecycle: { kind: 'body', phase: 'composition' },
  Config: drbSessionConfig,
  async body(ctx, raw) {
    drbSessionConfig.parse(raw)
    installRowGrant(ctx, DRB_COMPONENT)
    const runtime = () => ctx.get(toolRuntimeKey) as ToolRuntimeService<unknown, never> | undefined
    const arrivals = createPersonArrivals()
    const holder = toolRuntimeHolder(ctx)
    const personPorts: PersonCallPorts = {
      verifier: () => holder.verifier(),
      issue: tenant => holder.personCalls(tenant),
      places: input => ownDirectories(ctx, input),
      catalog: () => ctx.get(toolCatalogKey),
      runtime,
      release: () => releaseOf(ctx),
      ...toolSettingReadsOf(ctx),
      arrivals,
    }
    const calls = drbProgramCalls(() => runtime()?.queries, {
      ...createPersonCalls(personPorts),
      ofTenant: tenant => holder.personCalls(tenant),
    })
    const tenantCalls = createTenantCalls(personPorts)
    new TenantCallsService(ctx, tenantCalls, tenant => holder.personCalls(tenant))
    const archive = drbArchiveCarrier({
      operate: () => (ctx.get(drbKey) as DrbServices | undefined)?.operate,
      authorOf: archiveAuthorOf({
        personCalls: tenant => holder.personCalls(tenant),
        calls: tenantCalls,
        scheduleOf: (owner, schedule) => scheduleViewOf(ctx, owner, schedule),
      }),
      contentOf: delivery => jobContentOf(ctx, delivery),
    })
    ctx.inject([scheduleCarriersKey], child =>
      child.get(scheduleCarriersKey)?.register({ kind: 'archive', ref: DRB_ARCHIVE }, archive),
    )
    ctx.inject([toolRuntimeKey], child =>
      (child.get(toolRuntimeKey) as ToolRuntimeService<unknown, never>).registerResultReceiver(
        PERSON_CALL_CONSUMER.owner,
        personCallReceiver(arrivals),
      ),
    )
    const system = ctx.get(DRB_PRINCIPAL_KEY) as unknown
    const reads = consumerReads(ctx, system)
    const consumers = sessionConsumers(reads)
    followAttached(ctx, reads)
    followReach(ctx, reads, { kind: 'system', component: DRB_COMPONENT })
    const handoffs = drbHandoffs(workPortOf(ctx, system))
    ctx.inject([drbPortsKey], child => {
      ;(child.get(drbPortsKey) as DrbPortsService).attach('consumers', consumers)
      ;(child.get(drbPortsKey) as DrbPortsService).attach('programCalls', calls)
      ;(child.get(drbPortsKey) as DrbPortsService).attach('handoffs', handoffs)
    })
    ctx.inject([sessionInputSourcesKey], child =>
      (child.get(sessionInputSourcesKey) as SessionInputSourcesService).register(
        drbHandoffSource(DRB_COMPONENT),
      ),
    )
    return {
      async stop() {
        return { kind: 'settled' }
      },
    }
  },
})
