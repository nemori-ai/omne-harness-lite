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
import type { RegistryForPipeline } from '@omne-harness/server-entry'
import type { ProtocolContract } from '@omne-harness/public-contract'
import { AccessCallsProvider, ProtocolCallsProvider } from '@omne-harness/server-entry/cordis'
import { telemetryKey } from '@omne-harness/telemetry-cordis-contract/cordis'
import { OUTBOUND_GATE_KEY, outboundGateOf } from '../../outbound-gate.ts'
import { announceToParent, answerParent, UNIT_TOPIC } from '../../parent-channel.ts'
import {
  addressOf,
  routesOf,
  unitNamed,
  unitOf,
  type RouteDeclaration,
} from '../../route-request.ts'
import { defineRow, type RowHandle } from '../../row.ts'
import { serverEntryConfig } from './config.ts'
import { accessIdentityOfCall } from './identity.ts'
import { entryAccess } from './access.ts'
import { unitGateOf } from '../../unit-gate.ts'
import { callerTokenKey } from './caller-token-key.ts'

const LOOPBACK = '127.0.0.1'

async function build(ctx: Context, raw: unknown): Promise<RowHandle> {
  const { listenPath, callerTokenKeyFile, ...config } = serverEntryConfig.parse(raw)
  const pass = outboundGateOf(ctx)
  const owner = (raw as Record<string, unknown> | null)?.['unitOwner']
  let declarations: Declarations = NOTHING
  const identity = accessIdentityOfCall(ctx)
  const callerTokens = createCallerTokens({
    verifier: { verify: value => ctx.principalVerifier.verify(value) },
    key: callerTokenKey(callerTokenKeyFile),
    resume: identity.resumeLogin,
  })
  const entry = createServerEntry({
    config: {
      listenAddress: LOOPBACK,
      ...config,
      ...(listenPath === undefined ? {} : { listenPath }),
    },
    access: {
      ...entryAccess(ctx, ctx.telemetry, identity, callerTokens),
      beforeOutbound: () => pass(),
      unitHold: async input => {
        // The storage this process holds units through is the worker's, assembled after this row: ask it now.
        const gate = unitGateOf(ctx)
        if (gate === undefined) return { kind: 'held' }
        const address = addressOf(input.path)
        const declaration = address === undefined ? undefined : declarations.at(address)
        if (declaration === undefined) return { kind: 'held' }
        const unit = unitOf(declaration, input.headers, input.body)
        const answer = unit === undefined ? { kind: 'held' as const } : await gate.hold(unit)
        return answer
      },
    },
  })
  new AccessCallsProvider(ctx, input => entry.call(input))
  new ProtocolCallsProvider(ctx, entry)
  declarations = tellDaemonRoutes(
    ctx,
    Object.values(config.maxBodyBytes),
    typeof owner === 'string' ? owner : undefined,
  )
  ctx.effect(() => () => entry.stop(), 'server-entry.listener')
  if (process.send !== undefined) {
    const adopting = answerParent(UNIT_TOPIC, async (asking, tell) => {
      const unit = unitNamed(Reflect.get(Object(asking), 'adopt'))
      const answer = unit === undefined ? undefined : await unitGateOf(ctx)?.hold(unit)
      if (answer?.kind === 'elsewhere') tell({ kind: 'unit', owner: answer.owner })
    })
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

type Declarations = Readonly<{ at(address: string): RouteDeclaration | undefined }>

const NOTHING: Declarations = { at: () => undefined }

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
  if (registry?.subscribe === undefined) return NOTHING
  const mounted = new Map<string, ProtocolContract>()
  const tell = (): void => {
    announceToParent({
      announce: 'routes',
      routes: [...mounted.values()].flatMap(contract => routesOf(contract)),
      maxBytes: Math.max(...caps),
      ...(owner === undefined ? {} : { owner }),
    })
  }
  const subscription = registry.subscribe(change => {
    if (change.change !== 'mounted' && change.change !== 'unmounted') return
    const key = `${change.protocol.name}/v${String(change.protocol.major)}`
    if (change.change === 'mounted') mounted.set(key, change.protocol.contract)
    else mounted.delete(key)
    tell()
  })
  for (const protocol of subscription.protocols)
    mounted.set(`${protocol.name}/v${String(protocol.major)}`, protocol.contract)
  tell()
  ctx.effect(() => () => subscription.unsubscribe(), 'server-entry.route-report')
  return {
    at(address) {
      for (const contract of mounted.values())
        for (const route of routesOf(contract)) if (route.address === address) return route
      return undefined
    },
  }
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
