import { setTimeout as sleep } from 'node:timers/promises'
import type { Principal } from '@omne-harness/access-cordis-contract'
import { principalIssuerKey, principalVerifierKey } from '@omne-harness/identity/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  ENDED_LEG_RETENTION_MS,
  INTAKE_INTERVAL_MS,
  INTAKE_START_MS,
  IntakeRunner,
  LEG_EXPIRY_MS,
  LegRegistry,
} from '@omne-harness/live'
import {
  createFrontOver,
  createFrontPort,
  createIntakeSessionPort,
  createLiveLine,
  LineFollower,
  LIVE_CALL_BLOCK,
  liveCallBlock,
} from '@omne-harness/live-adapters'
import {
  LiveFrontService,
  LiveHandshakeProvider,
  LiveLegsProvider,
  liveFrontKey,
  liveSourcesPlugin,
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
import { sessionContextBlocksKey } from '@omne-harness/session-cordis-contract/cordis'
import { z } from 'zod'
import { LIVE_PRINCIPAL_KEY } from '../../entry/live-principal.ts'
import { tenantScope } from '../../entry/tenant-scope.ts'
import { localityKey, type Locality } from '../../locality/index.ts'
import { defineRow } from '../../row.ts'
import {
  SESSION_HOLDERS_KEY,
  sessionHoldersIn,
  type SessionHolders,
} from '../../session-holders.ts'
import { definitionMappingsKey } from '../agent-adoptions/definition-mappings.ts'
import { sessionModesInstallationKey } from '../session-ad03/modes.ts'
import { sessionWorkingDirectoryKey } from '../session-ad03/working-directory.ts'
import { LIVE_COMPONENT } from '../authorization/grants.ts'
import { installRowGrant } from '../authorization/row-grants.ts'
import { INTAKE_GIVES, INTAKE_GUEST_EXAMPLE, intakeGuestForm } from './guest-source.ts'
import { liveScreenHelperExemplar } from './exemplar.ts'
import { answerGives, crossingGive } from './intake-crossing.ts'
import { archiveFronts, callEndsOf, frontPortsOf, legCallerOf, linePortsOf } from './front.ts'
import { intakePortEntry } from './intake-port.ts'
import { crossingLegs } from './leg-crossing.ts'
import { openingsOf } from './opening.ts'
import { principalFacts } from '../session-access/principal-facts.ts'
import { workPortOf } from '../session-provider/work-port.ts'

const positive = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER)

/** The policy of the legs (how long a ready leg waits, how long an ended one is kept) and of the input sources of a call
 * (how long a start may take, the least time between two entries of one source). */
export const liveConfig = z.strictObject({
  expiryMs: positive.default(LEG_EXPIRY_MS),
  endedRetentionMs: positive.default(ENDED_LEG_RETENTION_MS),
  intakeStartMs: positive.default(INTAKE_START_MS),
  intakeIntervalMs: positive.default(INTAKE_INTERVAL_MS),
})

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

const pause = (ms: number, until: AbortSignal): Promise<void> =>
  sleep(ms, undefined, { signal: until, ref: false }).catch(() => undefined)

/** The legs of this process and the fronts of their calls: the device side, Model's handshake port, what a front and its
 * session say to each other with the sources of it, the block `live.call`, and the point `live.intake-sources`. It re-runs on a swap: the legs live in this row alone, and each one it held ends as lost. */
export const liveRow = defineRow({
  row: 'live',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [liveLegsKey, modelLiveHandshakeKey, liveFrontKey],
    injects: [
      principalIssuerKey,
      principalVerifierKey,
      LIVE_PRINCIPAL_KEY,
      dynamisKey,
      localityKey,
      definitionMappingsKey,
      sessionModesInstallationKey,
      sessionWorkingDirectoryKey,
    ],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'body', phase: 'composition' },
  Config: liveConfig,
  async body(ctx, raw) {
    const { expiryMs, endedRetentionMs, intakeStartMs, intakeIntervalMs } = liveConfig.parse(raw)
    const system = ctx.get(LIVE_PRINCIPAL_KEY) as unknown
    const locality = ctx.get(localityKey) as Locality
    const callerOf = legCallerOf(ctx)
    const { send } = workPortOf(ctx, system)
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
      session: createIntakeSessionPort(send),
      async caller(tenant, login) {
        const caller = await callerOf(tenant, login)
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
    const follower = new LineFollower({ ...linePortsOf(ctx), send, pause })
    ctx.effect(() => () => follower.dispose(), 'live.line')
    const legs = new LegRegistry({
      front: createFrontPort(
        frontPortsOf(ctx, { system, begins: (front, after) => follower.begins(front, after) }),
      ),
      policy: { expiryMs, endedRetentionMs },
      watch: {
        offered: (leg, login, sources) => intake.offered(leg, login, sources),
        changed(leg) {
          intake.changed(leg)
          follower.changed(leg)
        },
      },
    })
    ctx.effect(() => () => legs.dispose())
    ctx.on('session-cordis-contract/committed', (tenant, session, _revision, _source, kinds) => {
      follower.committed(tenant, session, kinds)
      const text = kinds.includes('session.frozen') ? tenantCodec.encode(tenant) : null
      if (text?.ok) legs.sessionLost(text.value, session)
    })
    archiveFronts(ctx, createFrontOver({ over: call => legs.frontOver(call), send }))
    const endsOf = callEndsOf(ctx)
    const openings = openingsOf(ctx, locality, endsOf)
    const everywhere = crossingLegs(locality, legs)
    ctx.effect(
      () => () => {
        openings.withdraw()
        everywhere.withdraw()
      },
      'live.crossings',
    )
    new LiveLegsProvider(ctx, legs, intake)
    new LiveHandshakeProvider(ctx, everywhere)
    new LiveFrontService(ctx, { line: createLiveLine({ endsOf, send }), openings })
    ctx.inject([sessionContextBlocksKey], child => {
      child[sessionContextBlocksKey].register(LIVE_CALL_BLOCK, liveCallBlock(follower))
    })
    ctx.plugin(liveSourcesPlugin(LIVE_COMPONENT))
    return {
      async stop() {
        legs.dispose()
        return { kind: 'settled' as const }
      },
    }
  },
})
