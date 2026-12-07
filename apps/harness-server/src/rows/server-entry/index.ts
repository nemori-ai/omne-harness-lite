import type { Context } from '@deepseek-ai/cordis'
import {
  accessCallsKey,
  accessRegistryKey,
  protocolCallsKey,
} from '@omne-harness/access-cordis-contract/cordis'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import { principalIssuerKey, principalVerifierKey } from '@omne-harness/identity/cordis'
import { createCallerTokens } from '@omne-harness/identity-access'
import { createServerEntry } from '@omne-harness/server-entry'
import { AccessCallsProvider, ProtocolCallsProvider } from '@omne-harness/server-entry/cordis'
import { telemetryKey } from '@omne-harness/telemetry-cordis-contract/cordis'
import { OUTBOUND_GATE_KEY, outboundGateOf } from '../../outbound-gate.ts'
import { defineRow, type RowHandle } from '../../row.ts'
import { serverEntryConfig } from './config.ts'
import { accessIdentityOfCall } from './identity.ts'
import { entryAccess } from './access.ts'
import { callerTokenKey } from './caller-token-key.ts'

const LOOPBACK = '127.0.0.1'

async function build(ctx: Context, raw: unknown): Promise<RowHandle> {
  const { callerTokenKeyFile, ...config } = serverEntryConfig.parse(raw)
  const pass = outboundGateOf(ctx)
  const identity = accessIdentityOfCall(ctx)
  const callerTokens = createCallerTokens({
    verifier: { verify: value => ctx.principalVerifier.verify(value) },
    key: callerTokenKey(callerTokenKeyFile),
    resume: identity.resumeLogin,
  })
  const entry = createServerEntry({
    config: { listenAddress: LOOPBACK, ...config },
    access: {
      ...entryAccess(ctx, ctx.telemetry, identity, callerTokens),
      beforeOutbound: () => pass(),
    },
  })
  new AccessCallsProvider(ctx, input => entry.call(input))
  new ProtocolCallsProvider(ctx, entry)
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
