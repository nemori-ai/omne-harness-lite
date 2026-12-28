import type { Context } from '@deepseek-ai/cordis'
import {
  AccessRegistryService,
  accessCallsKey,
  accessRegistryKey,
  protocolCallsKey,
} from '@omne-harness/access-cordis-contract/cordis'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import { principalIssuerKey, principalVerifierKey } from '@omne-harness/identity/cordis'
import { createCallerTokens } from '@omne-harness/identity-access'
import { createServerEntry } from '@omne-harness/server-entry'
import type { RegistryForPipeline, ServerEntry } from '@omne-harness/server-entry'
import { AccessCallsProvider, ProtocolCallsProvider } from '@omne-harness/server-entry/cordis'
import { telemetryKey } from '@omne-harness/telemetry-cordis-contract/cordis'
import { localityKey, type Locality } from '../../locality/index.ts'
import { OUTBOUND_GATE_KEY, outboundGateOf } from '../../outbound-gate.ts'
import { announceToParent, answerParent, UNIT_TOPIC } from '../../parent-channel.ts'
import { defineRow, type RowHandle } from '../../row.ts'
import { serverEntryConfig } from './config.ts'
import { NOTHING, reportRoutes, type Declarations } from './daemon-routes.ts'
import { noteCommits } from './unit-notes.ts'
import { adoptWhenAsked, holdForRequest } from './unit-requests.ts'
import { forwardedCalls } from './forwarded.ts'
import { loginStateCodec, tenantCodec } from '@omne-harness/legal-identity'
import type { SessionId } from '@omne-harness/session-contract'
import { accessIdentityOfCall, governanceOfCall } from './identity.ts'
import { entryAccess } from './access.ts'
import { unitActivity, unitKeyOf } from '../../unit-activity.ts'
import {
  endPausedRunOf,
  openRunOf,
  tenantGateOf,
  UNIT_WATCHING_KEY,
  unitGateOf,
  type UnitWatching,
} from '../../unit-gate.ts'
import { callerTokenKey } from './caller-token-key.ts'

const LOOPBACK = '127.0.0.1'

async function build(ctx: Context, raw: unknown): Promise<RowHandle> {
  const { listenPath, callerTokenKeyFile, ...config } = serverEntryConfig.parse(raw)
  const pass = outboundGateOf(ctx)
  const owner = (raw as Record<string, unknown> | null)?.['unitOwner']
  let declarations: Declarations = NOTHING
  const activity = process.send === undefined ? undefined : unitActivity
  const identity = accessIdentityOfCall(ctx)
  const callerTokens = createCallerTokens({
    verifier: { verify: value => ctx.principalVerifier.verify(value) },
    key: callerTokenKey(callerTokenKeyFile),
    resume: identity.resumeLogin,
    checkLogin: async loginText => {
      const parsed = loginStateCodec.parse(loginText)
      if (!parsed.ok) return 'denied'
      const listed = await governanceOfCall(ctx).queryOwnValidLogins({ login: parsed.value })
      if (listed.kind === 'basis-unavailable') return 'unavailable'
      return listed.kind === 'succeeded' ? 'valid' : 'denied'
    },
  })
  let made: ServerEntry | undefined
  const unwatched = new Set<(unit: string) => void>()
  const forward = forwardedCalls(ctx, () => made)
  const entry = createServerEntry({
    config: {
      listenAddress: LOOPBACK,
      ...config,
      ...(listenPath === undefined ? {} : { listenPath }),
    },
    access: {
      ...entryAccess(ctx, ctx.telemetry, identity, callerTokens),
      beforeOutbound: () => pass(),
      // The storage this process holds units through is the worker's, assembled after this row: ask it then.
      unitHold: holdForRequest(
        {
          unit: () => unitGateOf(ctx),
          tenant: () => tenantGateOf(ctx),
          pause: () => endPausedRunOf(ctx),
        },
        () => declarations,
        activity,
      ),
      forward,
      onUnitUnwatched: unit => {
        for (const each of unwatched) each(unit)
      },
    },
  })
  made = entry
  ctx.provide(UNIT_WATCHING_KEY, {
    watched: unit => entry.unitWatched(unit),
    onUnwatched: listener => {
      unwatched.add(listener)
      return () => void unwatched.delete(listener)
    },
  } satisfies UnitWatching)
  new AccessCallsProvider(ctx, input => entry.call(input))
  new ProtocolCallsProvider(ctx, entry)
  declarations = tellDaemonRoutes(
    ctx,
    Object.values(config.maxBodyBytes),
    typeof owner === 'string' ? owner : undefined,
  )
  ctx.effect(() => () => entry.stop(), 'server-entry.listener')
  ctx.inject([localityKey], function entryUnitDrops(child) {
    const locality = child.get(localityKey) as Locality
    child.effect(
      () =>
        locality.onUnitDrop(unit => {
          if (unit.kind === 'session')
            entry.endUnitObservations(unitKeyOf(unit.tenant, unit.session))
        }),
      'server-entry.unit-drops',
    )
  })
  if (process.send !== undefined) {
    const adopting = answerParent(
      UNIT_TOPIC,
      adoptWhenAsked(
        () => unitGateOf(ctx),
        activity,
        () => endPausedRunOf(ctx),
        () => openRunOf(ctx),
        ({ tenant, session }) => {
          const named = tenantCodec.parse(tenant)
          if (named.ok)
            void ctx.parallel('session-cordis-contract/taken-up', named.value, session as SessionId)
        },
      ),
    )
    noteCommits(ctx, unitActivity)
    ctx.effect(() => () => void adopting.close(), 'server-entry.unit-adoption')
  }
  return {
    async start() {
      await entry.start()
    },
    async stop() {
      await entry.stop()
      return { kind: 'settled' }
    },
  }
}

/** In a worker of a daemon: says which mounted operations are routed by a session, for the front door. */
function tellDaemonRoutes(
  ctx: Context,
  caps: readonly number[],
  owner: string | undefined,
): Declarations {
  if (process.send === undefined) return NOTHING
  const registry = ctx.get(accessRegistryKey, false) as
    | (AccessRegistryService & { subscribe?: RegistryForPipeline['subscribe'] })
    | undefined
  const subscribe = registry?.subscribe?.bind(registry)
  if (subscribe === undefined) return NOTHING
  const told = reportRoutes(subscribe, announceToParent, { caps, owner })
  ctx.effect(() => () => told.close(), 'server-entry.route-report')
  return told
}

const INJECT = [
  principalIssuerKey,
  principalVerifierKey,
  telemetryKey,
  dynamisKey,
  OUTBOUND_GATE_KEY,
] as const

export const serverEntryRow = defineRow({
  row: 'server-entry',
  implementation: 'real',
  swap: { way: 'restart', why: "it holds the server's listening port" },
  manifest: {
    provides: [accessRegistryKey, accessCallsKey, protocolCallsKey],
    injects: [...INJECT],
    sameProviderGroup: null,
  },
  contracts: { [protocolCallsKey]: `${protocolCallsKey}/2` },
  forExternalRows: [protocolCallsKey],
  lifecycle: { kind: 'body', phase: 'entry' },
  Config: serverEntryConfig,
  body: build,
})
