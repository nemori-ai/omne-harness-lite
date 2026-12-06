import type { Context } from '@deepseek-ai/cordis'
import {
  accessCallsKey,
  accessRegistryKey,
  protocolCallsKey,
} from '@omne-harness/access-cordis-contract/cordis'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import { principalIssuerKey } from '@omne-harness/identity/cordis'
import { createServerEntry } from '@omne-harness/server-entry'
import { AccessCallsProvider, ProtocolCallsProvider } from '@omne-harness/server-entry/cordis'
import { telemetryKey } from '@omne-harness/telemetry-cordis-contract/cordis'
import { OUTBOUND_GATE_KEY, outboundGateOf } from '../../outbound-gate.ts'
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
