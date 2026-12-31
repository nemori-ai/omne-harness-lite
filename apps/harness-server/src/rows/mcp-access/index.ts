import type { Context } from '@deepseek-ai/cordis'
import { accessRegistryKey } from '@omne-harness/access-cordis-contract/cordis'
import { principalIssuerKey } from '@omne-harness/identity/cordis'
import type { McpFaces, McpPrincipals } from '@omne-harness/mcp-access'
import { createMcpAccessPlugin } from '@omne-harness/mcp-access/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { isMillis, type ChangeAbout } from '@omne-harness/mcp-contract'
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
import { elsewhereOf } from '../work-unit/elsewhere.ts'
import { HEEDED } from '../work-unit/heeded.ts'
import { changesOnSlots, inspectOnSlots, statusOnSlots } from './slots.ts'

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

/** The endpoints and the events of a tenant may have changed: by this process, by what another one says of its own
 *  connections, or by a commit another process made to what an endpoint is read from. */
export function mcpStatusOf(status: McpFaces['status'], ctx: Context): McpFaces['status'] {
  const elsewhere = elsewhereOf(ctx, { participants: HEEDED.ENDPOINTS })
  const others = onSlots.get(ctx.root)
  return {
    inspect: async (access, ref) =>
      inspectOnSlots(others?.reads(), await status.inspect(access, ref), {
        ...access,
        ref,
      } as never),
    subscribe(listener) {
      const changed = (other: string, about: ChangeAbout): void => {
        const tenant = tenantCodec.parse(other)
        if (tenant.ok) listener.changed(tenant.value, about)
      }
      const ends = [
        status.subscribe(listener),
        others?.changes(({ tenant, about }) => changed(tenant, about)),
        elsewhere(other => {
          changed(other, 'endpoints')
          changed(other, 'events')
        }),
      ]
      return () => ends.forEach(end => end?.())
    },
  }
}

type OnSlots = Readonly<{
  reads: ReturnType<typeof statusOnSlots>
  changes: ReturnType<typeof changesOnSlots>
}>
const onSlots = new WeakMap<Context, OnSlots>()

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
      onSlots.set(ctx.root, { reads: statusOnSlots(ctx, local), changes: changesOnSlots(ctx) })
      return plugin.apply(ctx, config)
    },
  },
})
