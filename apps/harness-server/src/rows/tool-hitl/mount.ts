import type { Context } from '@deepseek-ai/cordis'
import type { SqlStorage, TenantDomainLookup } from '@omne-harness/sql-contract'
import { sessionDomainLookupKey, slotDomainLookupKey } from '@omne-harness/sql-contract/cordis'
import { hitlBackgroundWait, hitlDecisionWait } from '@omne-harness/human-intervention-tool'
import { fail } from '@omne-harness/operation-result'
import { tenantCodec } from '@omne-harness/legal-identity'
import { toolCommandsKey } from '@omne-harness/tool-cordis-contract/cordis'
import { instantTextOf } from '../../entry/time.ts'
import { sessionWorkReaderOf } from '../../entry/tool-requests.ts'
import { localityKey, type Locality } from '../../locality/index.ts'
import { settingsSecretCustodyKey } from '../secret-custody/index.ts'
import { mountDecisionRoute } from '../tool-runtime/decision-routes.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { callsOnSlots, callStandingsHere } from './call-standing.ts'
import { createToolHitlBridge, TOOL_HITL_OWNER } from './bridge.ts'
import { toolHitlHolder } from './holder.ts'
import { createToolHitlHost } from './host.ts'
import { currentInstanceHost, wakeOnDecision } from './wake.ts'

export function mountToolHitl(
  ctx: Context,
  options: Readonly<{
    storage: SqlStorage
    domains: TenantDomainLookup
    combination: Readonly<{ combinationVersion: string; manifestDigest: string }>
  }>,
): void {
  const tool = toolRuntimeHolder(ctx)
  const hitl = toolHitlHolder(ctx)
  const calls = callsOnSlots(
    ctx,
    callStandingsHere(options.storage, () => ctx.get(slotDomainLookupKey, false) ?? undefined),
    currentInstanceHost(ctx),
  )
  const host = createToolHitlHost({
    ...options,
    owners: {
      sessions: () => ctx.get(sessionDomainLookupKey, false) ?? undefined,
      calls: calls.standing,
    },
    verifier: () => tool.verifier(),
    standing: () => tool.standing(),
    reservations: () => hitl.reservations(),
    now: () => instantTextOf(ctx, 'tool-hitl'),
    custody: () => ctx.get(settingsSecretCustodyKey, false) ?? undefined,
    decided: wakeOnDecision(
      () => calls,
      text => ctx.logger('tool-hitl').warn(text),
    ),
  })
  const readWork = sessionWorkReaderOf(ctx)
  const bridge = createToolHitlBridge({
    host: () => hitl.host,
    audience: () => hitl.audience,
    registrar: tenant => hitl.registrar(tenant),
    recoveryOf: async access => {
      const commands = ctx.get(toolCommandsKey)
      if (commands === undefined)
        return fail({
          kind: 'unavailable',
          dependency: TOOL_HITL_OWNER,
          diagnostic: 'tool commands are absent',
        })
      return commands.loadRecovery(access)
    },
    readWork: async ({ tenant, session }) => {
      const work = tool.workPrincipals()
      if (work === undefined) return undefined
      const issued = await work.forSession({ actor: 'coordinator', tenant, session })
      if ('failure' in issued) return issued
      return readWork({ principal: issued.ok, tenant, session })
    },
  })
  for (const { adoption } of [hitlDecisionWait, hitlBackgroundWait])
    mountDecisionRoute(ctx, { contract: adoption, bridge: () => hitl.bridge ?? undefined })
  // A card another process registered or answered is a commit of the tenant there: its notice tells the observers here.
  ctx.inject([localityKey], function toolHitlFollowed(child) {
    const locality = child.get(localityKey) as Locality
    child.effect(
      () =>
        locality.view('tool-hitl', {
          tenant: async tenant => host.changed(tenant),
          all: async () => host.changedAll(),
        }).withdraw,
      'tool-hitl.followed',
    )
  })
  ctx.on('session-cordis-contract/committed', (tenant, _session, _revision, _source, kinds) => {
    if (!kinds.includes('run.terminal')) return
    const text = tenantCodec.encode(tenant)
    const principal = hitl.registrar(tenant)
    if (!text.ok || principal === undefined) return
    void host
      .tenant(text.value)
      .then(at => (at.kind === 'ready' ? at.tenant.forms.sweepFormSecrets(principal) : undefined))
      .catch(() => undefined)
  })
  hitl.host = host
  hitl.bridge = bridge
  hitl.decidedCards = bridge.decidedCards
  ctx.effect(
    () => () => {
      if (hitl.host === host) hitl.host = null
      if (hitl.bridge === bridge) hitl.bridge = null
      if (hitl.decidedCards === bridge.decidedCards) hitl.decidedCards = null
      void host.close()
    },
    'tool-records.hitl',
  )
}
