import type { Context } from '@deepseek-ai/cordis'
import { principalIssuerKey, principalVerifierKey } from '@omne-harness/identity/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { McpFaces } from '@omne-harness/mcp-access'
import type { ChangeAbout, ConnectionState, EndpointRef } from '@omne-harness/mcp-contract'
import { mcpEndpointStatusKey } from '@omne-harness/mcp-cordis-contract/cordis'
import {
  createSlotReads,
  localityKey,
  type Locality,
  type SlotAccess,
  type SlotReads,
} from '../../locality/index.ts'
import { saidElsewhere, type SaidElsewhere } from '../work-unit/elsewhere.ts'

export const MCP_STATUS_TOPIC = 'mcp.endpoint-status'

type Status = McpFaces['status']
type Inspected = Awaited<ReturnType<Status['inspect']>>

const RANK: Readonly<Record<ConnectionState['kind'], number>> = {
  none: 0,
  ready: 1,
  preparing: 2,
  degraded: 3,
  lost: 4,
}

/** Each worker keeps its own connection to an endpoint: the endpoint stands as its worst one does. */
export function worseConnection(one: ConnectionState, other: ConnectionState): ConnectionState {
  return RANK[other.kind] > RANK[one.kind] ? other : one
}

const isOutcome = (value: unknown): value is Inspected =>
  typeof value === 'object' && value !== null && ('ok' in value || 'failure' in value)

/** How an endpoint stands across every worker; a worker that cannot be asked makes it unknown, never better. */
export async function inspectOnSlots(
  reads: SlotReads<'inspect'> | undefined,
  here: Inspected,
  ask: SlotAccess,
): Promise<Inspected> {
  if (reads === undefined || 'failure' in here) return here
  let connection = here.ok.connection
  for (const slot of reads.slots()) {
    if (slot === reads.self()) continue
    const asked = await reads.ask(slot, 'inspect', ask)
    if (asked.kind !== 'answered' || !isOutcome(asked.answer))
      return { failure: { kind: 'unknown' } }
    const there = asked.answer
    if ('ok' in there) connection = worseConnection(connection, there.ok.connection)
    else if (there.failure.kind === 'unknown') return there
  }
  return { ok: { ...here.ok, connection } }
}

/** Lays the reads by which the workers tell each other how their connections to an endpoint stand. */
export function statusOnSlots(
  ctx: Context,
  local: () => Status | undefined,
): () => SlotReads<'inspect'> | undefined {
  const held: { reads: SlotReads<'inspect'> | undefined } = { reads: undefined }
  ctx.inject([localityKey], function mcpStatusSlots(child) {
    const locality = child.get(localityKey) as Locality
    if (locality.selfSlot() === undefined) return
    child.effect(() => {
      const reads = createSlotReads<'inspect'>({
        locality,
        topic: MCP_STATUS_TOPIC,
        verifier: () => child.get(principalVerifierKey, false) ?? undefined,
        issuer: () => child.get(principalIssuerKey, false) ?? undefined,
        ops: {
          inspect: async ({ principal, tenant, ...rest }) => {
            const status = local()
            if (status === undefined) return { failure: { kind: 'unknown' } }
            return status.inspect({ principal, tenant } as never, rest['ref'] as EndpointRef)
          },
        },
      })
      held.reads = reads
      return () => {
        if (held.reads === reads) held.reads = undefined
        reads.withdraw()
      }
    }, 'mcp-access.status-slots')
  })
  return () => held.reads
}

export const MCP_CHANGED_TOPIC = 'mcp.endpoints-changed'

type Word = Readonly<{ tenant: string; about: ChangeAbout }>

function wordOf(raw: unknown): Word | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const tenant: unknown = Reflect.get(raw, 'tenant')
  const about: unknown = Reflect.get(raw, 'about')
  return typeof tenant === 'string' && (about === 'endpoints' || about === 'events')
    ? { tenant, about }
    : undefined
}

/** Each worker keeps its own connections, and no commit tells that one of them came or went. */
export const changesOnSlots = (ctx: Context): SaidElsewhere<Word> =>
  saidElsewhere(ctx, {
    topic: MCP_CHANGED_TOPIC,
    needs: [mcpEndpointStatusKey],
    read: wordOf,
    own: (child, say) =>
      (child.get(mcpEndpointStatusKey) as Status).subscribe({
        changed(of, about) {
          const tenant = tenantCodec.encode(of)
          if (tenant.ok) say({ tenant: tenant.value, about })
        },
        closed: () => undefined,
      }),
  })
