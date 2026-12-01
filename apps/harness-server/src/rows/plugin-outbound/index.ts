import type { Context } from '@deepseek-ai/cordis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { z } from 'zod'
import { OUTBOUND_GATE_KEY, outboundGateOf } from '../../outbound-gate.ts'
import { defineRow } from '../../row.ts'
import { createSend } from './client.ts'
import { releaseOutboundFacts } from './facts.ts'
import { outboundPortEntry } from './port.ts'

/** The time one request may take, shorter than a call of a plugin's code may wait, and the most bytes a body may have either way. */
export const pluginOutboundConfig = z.strictObject({
  timeoutMs: z.number().int().min(1).max(29_999).default(10_000),
  maxBodyBytes: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).default(1_048_576),
})

/** Lends the code of plugins the port `outbound`: HTTP to the hosts a plugin declared, with the credentials the host puts in. */
export const pluginOutboundRow = defineRow({
  row: 'plugin-outbound',
  implementation: 'real',
  swap: 'rerun',
  manifest: { provides: [], injects: [OUTBOUND_GATE_KEY], sameProviderGroup: null },
  lifecycle: { kind: 'body', phase: 'composition' },
  Config: pluginOutboundConfig,
  async body(ctx: Context, config: unknown) {
    const { timeoutMs, maxBodyBytes } = pluginOutboundConfig.parse(config)
    const entry = outboundPortEntry({
      facts: releaseOutboundFacts(ctx),
      send: createSend({ timeoutMs, maxBodyBytes }),
      pass: outboundGateOf(ctx),
      maxBodyBytes,
    })
    ctx.inject([dynamisKey], child => void (child.get(dynamisKey) as DynamisService).put([entry]))
    return {
      async start() {},
      async stop() {
        return { kind: 'settled' as const }
      },
    }
  },
})
