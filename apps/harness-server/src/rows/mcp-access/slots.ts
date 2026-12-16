import type { Context } from '@deepseek-ai/cordis'
import { principalIssuerKey, principalVerifierKey } from '@omne-harness/identity/cordis'
import type { McpFaces } from '@omne-harness/mcp-access'
import type { ConnectionState, EndpointRef } from '@omne-harness/mcp-contract'
import {
  createSlotReads,
  localityKey,
  type Locality,
  type SlotAccess,
  type SlotReads,
} from '../../locality/index.ts'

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
