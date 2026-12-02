import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import type { DrbServices } from '@omne-harness/drb-contract'
import { drbKey, drbPortsKey, type DrbPortsService } from '@omne-harness/drb-cordis-contract/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import { scheduleCarriersKey } from '@omne-harness/schedule-cordis-contract/cordis'
import type { SessionDirectory, SessionId } from '@omne-harness/session-contract'
import {
  sessionInputSourcesKey,
  sessionKey,
  sessionWorkPrincipalsKey,
  type SessionInputSourcesService,
  type SessionService,
} from '@omne-harness/session-cordis-contract/cordis'
import { DRB_PRINCIPAL_KEY } from '../../entry/drb-principal.ts'
import { sessionWorkReaderOf } from '../../entry/tool-requests.ts'
import { inputFateRead, sessionsPortDeps } from '../session-input-sources/port.ts'
import { defineRow } from '../../row.ts'
import { DRB_COMPONENT } from '../authorization/grants.ts'
import { installRowGrant } from '../authorization/row-grants.ts'
import { coordinatorPrincipalsOf } from '../session-adapters/coordinator.ts'
import { sessionConsumers, workFactsOf, type ConsumerReads } from './consumers.ts'
import { drbHandoffSource, drbHandoffs } from './handoffs.ts'
import { DRB_ARCHIVE, drbArchiveCarrier } from './archive.ts'
import { archiveAuthorOf, type SessionLife } from './archive-author.ts'
import { jobContentOf } from './archive-content.ts'
import {
  createPersonArrivals,
  createPersonCalls,
  createTenantCalls,
  personCallReceiver,
  type PersonCallPorts,
} from './person-calls.ts'
import { drbProgramCalls } from './program-calls.ts'
import { followReach } from './reach.ts'
import { drbDirectoryTargets, drbTargets } from './targets.ts'
import { releaseOf } from '../../entry/tool-release.ts'
import { toolOperatorSettingsKey } from '../tool-host/operator-settings.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { PERSON_CALL_CONSUMER } from '../tool-runtime/person-call.ts'
import {
  toolCatalogKey,
  toolRuntimeKey,
  type ToolRuntimeService,
} from '@omne-harness/tool-cordis-contract/cordis'

export const drbSessionConfig = z.strictObject({})

/** Session read the way DRB's consumers port reads it, each service taken at each read. */
function consumerReads(ctx: Context, system: unknown): ConsumerReads {
  const reader = ctx.intercept(sessionKey, { caller: 'reader' })
  // A selection asked by DRB enters the session as a person's does: through intake.
  const intake = ctx.intercept(sessionKey, { caller: 'intake' })
  const readWork = sessionWorkReaderOf(ctx)
  return {
    system,
    targets: drbTargets(ctx),
    management: () => (intake.get(sessionKey, false) as SessionService | undefined)?.management,
    directory: () =>
      (reader.get(sessionKey, false) as SessionService | undefined)?.directory as
        | SessionDirectory<unknown>
        | undefined,
    async readWork(tenant, session) {
      if (ctx.get(sessionWorkPrincipalsKey, false) === undefined) return undefined
      const issued = await coordinatorPrincipalsOf(ctx)({ tenant, session })
      if ('failure' in issued) return issued
      const work = await readWork({ principal: issued.ok, tenant, session })
      return work === undefined || 'failure' in work ? work : { ok: workFactsOf(work.ok) }
    },
  }
}

/** Whether a session can still act: its work read as the session itself, archived and frozen cannot. */
async function sessionLifeOf(
  ctx: Context,
  tenant: TenantId,
  session: SessionId,
): Promise<SessionLife> {
  const unavailable = (reason: string): SessionLife => ({ kind: 'unavailable', reason })
  if (ctx.get(sessionWorkPrincipalsKey, false) === undefined)
    return unavailable('sessions cannot be read now')
  const issued = await coordinatorPrincipalsOf(ctx)({ tenant, session }).catch(() => undefined)
  if (issued === undefined || ('failure' in issued && issued.failure.kind === 'unavailable'))
    return unavailable('the session of the agent cannot be read now')
  const gone = `the session ${session} of the agent that made the schedule`
  if ('failure' in issued) return { kind: 'blocked', reason: `${gone} is ${issued.failure.kind}` }
  const work = await sessionWorkReaderOf(ctx)({ principal: issued.ok, tenant, session })
  if (work === undefined) return unavailable('the session of the agent cannot be read now')
  if ('failure' in work) return { kind: 'blocked', reason: `${gone} is ${work.failure.kind}` }
  const { lifecycle } = work.ok
  return lifecycle === 'archived' || lifecycle === 'frozen'
    ? { kind: 'blocked', reason: `${gone} is ${lifecycle}` }
    : { kind: 'open' }
}

/** The side of sessions that knows DRB: it attaches DRB's consumers port while DRB's ports are there.
 * The DRB targets that session access and the step use read DRB at each call (`targets.ts`). */
export const drbSessionRow = defineRow({
  row: 'drb-session',
  implementation: 'real',
  swap: 'implementation',
  manifest: {
    provides: [],
    injects: [DRB_PRINCIPAL_KEY],
    sameProviderGroup: null,
  },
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
      roots: input => drbDirectoryTargets(ctx).roots(input),
      catalog: () => ctx.get(toolCatalogKey),
      runtime,
      release: () => releaseOf(ctx),
      operatorSettings: tool => ctx.get(toolOperatorSettingsKey)?.read(tool),
      arrivals,
    }
    const calls = drbProgramCalls(() => runtime()?.queries, createPersonCalls(personPorts))
    const archive = drbArchiveCarrier({
      operate: () => (ctx.get(drbKey) as DrbServices | undefined)?.operate,
      authorOf: archiveAuthorOf({
        personCalls: tenant => holder.personCalls(tenant),
        calls: createTenantCalls(personPorts),
        sessionLife: (tenant, session) => sessionLifeOf(ctx, tenant, session),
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
    const reads = consumerReads(ctx, ctx.get(DRB_PRINCIPAL_KEY) as unknown)
    const consumers = sessionConsumers(reads)
    followReach(ctx, reads, { kind: 'system', component: DRB_COMPONENT })
    const handoffs = drbHandoffs({
      ...reads,
      accept: sessionsPortDeps(ctx).accept,
      fate: inputFateRead(ctx),
    })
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
