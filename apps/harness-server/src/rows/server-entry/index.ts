import type { Context } from '@deepseek-ai/cordis'
import {
  AccessRegistryService,
  accessCallsKey,
  accessRegistryKey,
  protocolCallsKey,
} from '@omne-harness/access-cordis-contract/cordis'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import { principalIssuerKey } from '@omne-harness/identity/cordis'
import { createServerEntry } from '@omne-harness/server-entry'
import type { RegistryForPipeline } from '@omne-harness/server-entry'
import type { ProtocolContract } from '@omne-harness/public-contract'
import { AccessCallsProvider, ProtocolCallsProvider } from '@omne-harness/server-entry/cordis'
import { telemetryKey } from '@omne-harness/telemetry-cordis-contract/cordis'
import { OUTBOUND_GATE_KEY, outboundGateOf } from '../../outbound-gate.ts'
import { announceToParent } from '../../parent-channel.ts'
import { routesOf } from '../../route-request.ts'
import { defineRow, type RowHandle } from '../../row.ts'
import { serverEntryConfig } from './config.ts'
import { accessIdentityOfCall } from './identity.ts'
import { entryAccess } from './access.ts'

const LOOPBACK = '127.0.0.1'

async function build(ctx: Context, raw: unknown): Promise<RowHandle> {
  const { listenPath, ...config } = serverEntryConfig.parse(raw)
  const pass = outboundGateOf(ctx)
  const entry = createServerEntry({
    config: {
      listenAddress: LOOPBACK,
      ...config,
      ...(listenPath === undefined ? {} : { listenPath }),
    },
    access: {
      ...entryAccess(ctx, ctx.telemetry, accessIdentityOfCall(ctx)),
      beforeOutbound: () => pass(),
    },
  })
  new AccessCallsProvider(ctx, input => entry.call(input))
  new ProtocolCallsProvider(ctx, input => entry.callWithProof(input))
  tellDaemonRoutes(ctx, Object.values(config.maxBodyBytes))
  ctx.effect(() => () => entry.stop(), 'server-entry.listener')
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
function tellDaemonRoutes(ctx: Context, caps: readonly number[]): void {
  if (process.send === undefined) return
  const registry = ctx.get(accessRegistryKey, false) as
    | (AccessRegistryService & { subscribe?: RegistryForPipeline['subscribe'] })
    | undefined
  if (registry?.subscribe === undefined) return
  const mounted = new Map<string, ProtocolContract>()
  const tell = (): void => {
    announceToParent({
      announce: 'routes',
      routes: [...mounted.values()].flatMap(contract => routesOf(contract)),
      maxBytes: Math.max(...caps),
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
}

const INJECT = [principalIssuerKey, telemetryKey, dynamisKey, OUTBOUND_GATE_KEY] as const

export const serverEntryRow = defineRow({
  row: 'server-entry',
  implementation: 'real',
  swap: { way: 'restart', why: "it holds the server's listening port" },
  manifest: {
    provides: [accessRegistryKey, accessCallsKey, protocolCallsKey],
    injects: [...INJECT],
    sameProviderGroup: null,
  },
  contracts: { [protocolCallsKey]: `${protocolCallsKey}/1` },
  forExternalRows: [protocolCallsKey],
  lifecycle: { kind: 'body', phase: 'entry' },
  Config: serverEntryConfig,
  body: build,
})
