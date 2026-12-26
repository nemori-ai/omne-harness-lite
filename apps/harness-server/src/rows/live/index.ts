import type { Context } from '@deepseek-ai/cordis'
import type { Principal } from '@omne-harness/access-cordis-contract'
import { principalIssuerKey } from '@omne-harness/identity/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  ENDED_LEG_RETENTION_MS,
  INTAKE_INTERVAL_MS,
  INTAKE_START_MS,
  IntakeRunner,
  LEG_EXPIRY_MS,
  LegRegistry,
} from '@omne-harness/live'
import { loopLackText } from '@omne-harness/agent-contract'
import {
  createIntakeSessionPort,
  createLegInputFate,
  createLegSessionInput,
  NO_LIVE_MODEL,
  type LegSessionPorts,
} from '@omne-harness/live-adapters'
import {
  LiveHandshakeProvider,
  LiveLegsProvider,
  liveIntakeSourcePlugin,
  liveLegSourcePlugin,
} from '@omne-harness/live-adapters/cordis'
import {
  declareIntakeSources,
  intakeSourcesOn,
  liveLegsKey,
} from '@omne-harness/live-cordis-contract/cordis'
import { ask } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { LIVE_INTAKE_SOURCES_POINT } from '@omne-harness/live-contract'
import { GUEST_FORMS_POINT } from '@omne-harness/plugin-host-local'
import { pluginOfFiber } from '@omne-harness/plugin-protocol'
import { modelLiveHandshakeKey } from '@omne-harness/model-cordis-contract/cordis'
import { sessionKey, type SessionService } from '@omne-harness/session-cordis-contract/cordis'
import { z } from 'zod'
import { LIVE_PRINCIPAL_KEY } from '../../entry/live-principal.ts'
import { tenantScope } from '../../entry/tenant-scope.ts'
import { defineRow } from '../../row.ts'
import {
  SESSION_HOLDERS_KEY,
  sessionHoldersIn,
  type SessionHolders,
} from '../../session-holders.ts'
import { LIVE_COMPONENT } from '../authorization/grants.ts'
import { installRowGrant } from '../authorization/row-grants.ts'
import { INTAKE_GIVES, INTAKE_GUEST_EXAMPLE, intakeGuestForm } from './guest-source.ts'
import { liveScreenHelperExemplar } from './exemplar.ts'
import { answerGives, crossingGive } from './intake-crossing.ts'
import { intakePortEntry } from './intake-port.ts'
import { accessIdentityOfCall } from '../server-entry/identity.ts'
import { principalFacts } from '../session-access/principal-facts.ts'
import { loopSelections, loopTargets } from '../session-access/loops.ts'
import { inputFateRead } from '../session-input-sources/port.ts'

const positive = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER)

/** How the check of a loop says no live model can be chosen now: the same text it writes, so the two cannot drift. */
const NO_LIVE_MODEL_TEXT = loopLackText({ what: 'model-kind', kind: 'live' })

/** The policy of the legs (how long a ready leg waits, how long an ended one is kept) and of the input sources of a call
 * (how long a start may take, the least time between two entries of one source). */
export const liveConfig = z.strictObject({
  expiryMs: positive.default(LEG_EXPIRY_MS),
  endedRetentionMs: positive.default(ENDED_LEG_RETENTION_MS),
  intakeStartMs: positive.default(INTAKE_START_MS),
  intakeIntervalMs: positive.default(INTAKE_INTERVAL_MS),
})

/** Session as the port of a leg needs it: the member of the login, the definition, the check of the loop, the intake. */
function legSessionPorts(ctx: Context): LegSessionPorts<Principal> {
  const identity = accessIdentityOfCall(ctx)
  const intake = ctx.intercept(sessionKey, { caller: 'intake' })
  const selections = loopSelections(ctx)
  const targets = loopTargets(ctx)
  return {
    async caller(tenant, login) {
      const issued = identity.resume(tenant, login)
      if (issued.outcome !== 'issued') return issued.outcome === 'denied' ? 'denied' : 'unavailable'
      const fact = principalFacts.describe(issued.principal)
      return fact === undefined ? 'unavailable' : { principal: issued.principal, ...fact }
    },
    async definition(access) {
      const read = await selections.read(access)
      if (read.kind === 'read') return read.definition
      return read.kind === 'refused' ? { failure: read.failure } : 'unavailable'
    },
    async loop(input) {
      const check = await targets.check(input)
      if (check.kind !== 'refused' || check.reason !== 'unfit') return check
      const lacks = (check.detail ?? '').split('; ')
      return lacks.includes(NO_LIVE_MODEL_TEXT) ? { kind: 'refused', reason: NO_LIVE_MODEL } : check
    },
    accept() {
      const work = (intake.get(sessionKey, false) as SessionService | undefined)?.work
      return work && (request => work.accept(request))
    },
  }
}

function pluginThatPutSource(
  dynamis: DynamisService,
  tenant: string,
  source: string,
): string | undefined {
  const legal = tenantCodec.parse(tenant)
  if (!legal.ok) return undefined
  const scope = tenantScope(legal.value)
  const answer = ask(dynamis.registry(), LIVE_INTAKE_SOURCES_POINT, source, scope)
  return answer.kind === 'one' ? pluginOfFiber(answer.entry.instance.fiber) : undefined
}

/** The legs of this process: the device side, Model's handshake port, the sources `live.leg` and `live.intake`, and the
 * point `live.intake-sources`. It re-runs on a swap: the legs live in this row alone, and each one it held ends as lost. */
export const liveRow = defineRow({
  row: 'live',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [liveLegsKey, modelLiveHandshakeKey],
    injects: [principalIssuerKey, LIVE_PRINCIPAL_KEY, dynamisKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'body', phase: 'composition' },
  Config: liveConfig,
  async body(ctx, raw) {
    const { expiryMs, endedRetentionMs, intakeStartMs, intakeIntervalMs } = liveConfig.parse(raw)
    const ports = legSessionPorts(ctx)
    installRowGrant(ctx, LIVE_COMPONENT)
    declareIntakeSources(ctx)
    const dynamis = ctx.get(dynamisKey) as DynamisService
    const form = intakeGuestForm({ intervalMs: intakeIntervalMs })
    ctx.effect(
      () =>
        dynamis.put([
          {
            point: GUEST_FORMS_POINT,
            key: LIVE_INTAKE_SOURCES_POINT,
            id: '',
            scope: [],
            rank: 0,
            digest: `${LIVE_INTAKE_SOURCES_POINT}@live`,
            item: {
              form,
              gives: INTAKE_GIVES,
              example: INTAKE_GUEST_EXAMPLE,
              trial: 'Publish it, start a call, and the intake of the call reads from this source.',
            },
          },
          liveScreenHelperExemplar,
        ]),
      'live.intake-guest-form',
    )
    const intake = new IntakeRunner({
      read: intakeSourcesOn(dynamis, text => {
        const tenant = tenantCodec.parse(text)
        if (!tenant.ok) throw new TypeError('live: no tenant')
        return tenantScope(tenant.value)
      }),
      session: createIntakeSessionPort({
        system: ctx.get(LIVE_PRINCIPAL_KEY) as unknown,
        accept: ports.accept,
      }),
      async caller(tenant, login) {
        const caller = await ports.caller(tenant, login)
        return typeof caller === 'string'
          ? undefined
          : { account: caller.account, principal: caller.principal }
      },
      policy: { startMs: intakeStartMs, intervalMs: intakeIntervalMs },
    })
    ctx.effect(
      () =>
        dynamis.put([
          intakePortEntry({
            give: crossingGive(
              () => sessionHoldersIn(ctx),
              input => intake.give(input),
            ),
            declaredBy: (tenant, source, plugin) =>
              pluginThatPutSource(dynamis, tenant, source) === plugin,
            accountOf: principal => principalFacts.describe(principal as Principal)?.account,
          }),
        ]),
      'live.intake-port',
    )
    ctx.inject([SESSION_HOLDERS_KEY], child => {
      const holders = child.get(SESSION_HOLDERS_KEY) as SessionHolders
      child.effect(() => answerGives(holders, input => intake.give(input)), 'live.intake-crossing')
    })
    const legs = new LegRegistry({
      sessionInput: createLegSessionInput(ports),
      inputFate: createLegInputFate({ caller: ports.caller, fate: inputFateRead(ctx) }),
      policy: { expiryMs, endedRetentionMs },
      watch: intake,
    })
    ctx.effect(() => () => legs.dispose())
    new LiveLegsProvider(ctx, legs, intake)
    new LiveHandshakeProvider(ctx, legs)
    ctx.plugin(liveLegSourcePlugin)
    ctx.plugin(liveIntakeSourcePlugin(LIVE_COMPONENT))
    return {
      async stop() {
        legs.dispose()
        return { kind: 'settled' as const }
      },
    }
  },
})
