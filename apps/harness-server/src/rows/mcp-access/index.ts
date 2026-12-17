import type { Context } from '@deepseek-ai/cordis'
import { accessRegistryKey } from '@omne-harness/access-cordis-contract/cordis'
import { principalIssuerKey } from '@omne-harness/identity/cordis'
import type { McpFaces, McpPrincipals } from '@omne-harness/mcp-access'
import { createMcpAccessPlugin } from '@omne-harness/mcp-access/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { isMillis } from '@omne-harness/mcp-contract'
import {
  mcpActionDiscoveryKey,
  mcpAdoptionViewKey,
  mcpEndpointConnectKey,
  mcpEndpointStatusKey,
  mcpEventSubscriptionsKey,
} from '@omne-harness/mcp-cordis-contract/cordis'
import { z } from 'zod'
import { defineRow } from '../../row.ts'
import { subscriberOf } from '../mcp/principal-key.ts'
import { memberActingOfCall } from '../server-entry/identity.ts'
import { bothEnded, elsewhereOf } from '../work-unit/elsewhere.ts'
import type { SlotReads } from '../../locality/index.ts'
import { inspectOnSlots, statusOnSlots } from './slots.ts'

const positive = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER)

export const mcpAccessConfig = z.strictObject({
  refresh: z.strictObject({ connectBoundMs: positive.refine(isMillis) }),
})

function mcpPrincipals(ctx: Context): McpPrincipals {
  const actForMember = memberActingOfCall(ctx)
  return {
    async actingFor(login, tenant) {
      const issued = await actForMember(login, tenant)
      return issued.outcome === 'issued' ? { ok: issued.principal } : { refused: issued.outcome }
    },
    subscriberOf,
  }
}

/** The endpoints and the events of a tenant may have changed: by this process, or by a commit another process made in
 *  the tenant. */
export function mcpStatusOf(status: McpFaces['status'], ctx: Context): McpFaces['status'] {
  const elsewhere = elsewhereOf(ctx)
  const reads = slotReads.get(ctx.root)
  return {
    inspect: async (access, ref) =>
      inspectOnSlots(reads?.(), await status.inspect(access, ref), { ...access, ref } as never),
    subscribe: listener =>
      bothEnded(
        status.subscribe(listener),
        elsewhere(other => {
          const tenant = tenantCodec.parse(other)
          if (!tenant.ok) return
          listener.changed(tenant.value, 'endpoints')
          listener.changed(tenant.value, 'events')
        }),
      ),
  }
}

const slotReads = new WeakMap<Context, () => SlotReads<'inspect'> | undefined>()

// The services of MCP are read at each call; while one is away the answer is basis-unavailable.
function facesOf(ctx: Context): McpFaces | undefined {
  const adoption = ctx.get(mcpAdoptionViewKey, false)
  const status = ctx.get(mcpEndpointStatusKey, false)
  const discovery = ctx.get(mcpActionDiscoveryKey, false)
  if (adoption === undefined || status === undefined || discovery === undefined) return undefined
  const connect = ctx.get(mcpEndpointConnectKey, false)
  const subscriptions = ctx.get(mcpEventSubscriptionsKey, false)
  return {
    adoption,
    status: mcpStatusOf(status, ctx),
    discovery,
    ...(connect === undefined ? {} : { connect }),
    ...(subscriptions === undefined ? {} : { subscriptions }),
  }
}

const plugin = createMcpAccessPlugin({ principals: mcpPrincipals, faces: facesOf })

/** mcp/v1 in the release: how the MCP endpoints of a tenant stand, and the refresh of one. */
export const mcpAccessRow = defineRow({
  row: 'mcp-access',
  implementation: 'real',
  swap: 'implementation',
  manifest: {
    provides: [],
    injects: [accessRegistryKey, principalIssuerKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: {
    ...plugin,
    inject: [accessRegistryKey, principalIssuerKey],
    Config: mcpAccessConfig,
    // Each worker keeps its own connections: they are told to each other once the row is up.
    apply(ctx: Context, config: unknown) {
      const local = () => ctx.get(mcpEndpointStatusKey, false) as McpFaces['status'] | undefined
      slotReads.set(ctx.root, statusOnSlots(ctx, local))
      return plugin.apply(ctx, config)
    },
  },
})
