import { Service, type Context } from '@deepseek-ai/cordis'
import type { Asker, Json } from '@omne-harness/drb-contract'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { MCP_SOURCE_PREFIX } from '@omne-harness/mcp-bridge'
import type { ActionDiscovery, EndpointRef, KnownAction } from '@omne-harness/mcp-contract'
import type { EndpointFacts, EndpointLook, McpMemberPorts } from '@omne-harness/mcp-drb'
import { attributesOf, offered, sourceNameOf, typeNameOf } from '../mcp-notification/sources.ts'
import type { HeldRefs } from './kept-adoption.ts'

export const mcpMemberLookKey = 'mcpMemberLook'

/** @owner apps/harness-server/src/rows/mcp
 * An endpoint as the DRB kind `mcp.endpoint` asks it: held, listed, open to programs, now. */
export class McpMemberLookService extends Service {
  readonly look: McpMemberPorts['look']
  constructor(ctx: Context, look: McpMemberPorts['look']) {
    super(ctx, mcpMemberLookKey)
    this.look = look
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    mcpMemberLook: McpMemberLookService
  }
}

export type MemberSources = Readonly<{
  held: HeldRefs
  programmable(tenant: TenantId, endpoint: string): Promise<boolean>
  discovery(): Pick<ActionDiscovery<unknown>, 'current' | 'eventTypes'> | undefined
}>

const plain = (value: JsonValue): Json => JSON.parse(writeJsonText(value)) as Json
const field = (value: Json, key: string): Json | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as { readonly [key: string]: Json })[key]
    : undefined

function actionOf(action: KnownAction) {
  const definition = plain(action.lastLawful.definition)
  const schema = field(definition, 'inputSchema') ?? { type: 'object' }
  const properties = field(schema, 'properties')
  const said = field(definition, 'description')
  return {
    name: action.name,
    summary: typeof said === 'string' && said !== '' ? said : action.name,
    parameters:
      typeof properties === 'object' && properties !== null && !Array.isArray(properties)
        ? Object.keys(properties)
        : [],
    schema,
  }
}

const UNKNOWN: EndpointLook = { kind: 'unavailable', reason: 'MCP cannot be read now' }

export function mcpMemberLook(sources: MemberSources): McpMemberPorts['look'] {
  return async (asker: Asker, endpoint: string): Promise<EndpointLook> => {
    const tenant = tenantCodec.parse(asker.tenant)
    if (!tenant.ok) return { kind: 'not-found' }
    const discovery = sources.discovery()
    const held = await sources.held(tenant.value)
    if (discovery === undefined || 'failure' in held) return UNKNOWN
    const ref: EndpointRef | undefined = held.ok.find(each => each.name === endpoint)
    if (ref === undefined) return { kind: 'not-found' }
    const access = { principal: asker.principal, tenant: tenant.value }
    const [catalog, events, programmable] = await Promise.all([
      discovery.current(access, ref),
      discovery.eventTypes(access, ref),
      sources.programmable(tenant.value, endpoint),
    ])
    if ('failure' in catalog)
      return catalog.failure.kind === 'not-available-to-you' ? { kind: 'not-found' } : UNKNOWN
    const types = 'ok' in events && events.ok.kind === 'acquired' ? offered(events.ok.types) : []
    const facts: EndpointFacts = {
      tool: `${MCP_SOURCE_PREFIX}${endpoint}`,
      source: types.length === 0 ? null : sourceNameOf(ref),
      usable:
        catalog.ok.kind === 'acquired'
          ? { ok: true }
          : { ok: false, reason: 'its actions have not been listed yet; refresh the endpoint' },
      programmable,
      watching: { state: 'watching' },
      actions: catalog.ok.kind === 'acquired' ? catalog.ok.actions.map(actionOf) : [],
      events: types.map(type => ({
        name: type.name,
        type: typeNameOf(type.name),
        attributes: attributesOf(type).map(each => each.name),
      })),
    }
    return { kind: 'found', facts }
  }
}
