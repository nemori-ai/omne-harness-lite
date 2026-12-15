import { Service, type Context } from '@deepseek-ai/cordis'
import type { Asker, Instant, Json, Watching } from '@omne-harness/drb-contract'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { tenantCodec, type Access, type TenantId } from '@omne-harness/legal-identity'
import { MCP_SOURCE_PREFIX } from '@omne-harness/mcp-bridge'
import type {
  ActionDiscovery,
  CatalogView,
  ConnectionState,
  EndpointRef,
  KnownAction,
  Millis,
} from '@omne-harness/mcp-contract'
import type { EndpointFacts, EndpointLook, McpMemberPorts } from '@omne-harness/mcp-drb'
import { attributesOf, offered, sourceNameOf, typeNameOf } from '../mcp-notification/sources.ts'
import type { HeldRefs } from './kept-adoption.ts'

export const mcpMemberLookKey = 'mcpMemberLook'

/** @owner apps/harness-server/src/rows/mcp
 * An endpoint as the DRB kind `mcp.endpoint` asks it: held, listed, open to programs, now. */
export class McpMemberLookService extends Service {
  readonly look: McpMemberPorts['look']
  readonly refresh: NonNullable<McpMemberPorts['refresh']>
  constructor(
    ctx: Context,
    look: McpMemberPorts['look'],
    refresh: NonNullable<McpMemberPorts['refresh']>,
  ) {
    super(ctx, mcpMemberLookKey)
    this.look = look
    this.refresh = refresh
  }
}

export const mcpEventTroublesKey = 'mcpEventTroubles'

/** @owner apps/harness-server/src/rows/mcp-notification
 * The events of a tenant's endpoints that do not arrive now, as the consumer of those events knows them; null until the tenant was looked at. */
export class McpEventTroublesService extends Service {
  readonly of: (tenant: string) => readonly Trouble[] | null
  constructor(ctx: Context, of: (tenant: string) => readonly Trouble[] | null) {
    super(ctx, mcpEventTroublesKey)
    this.of = of
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    mcpMemberLook: McpMemberLookService
    mcpEventTroubles: McpEventTroublesService
  }
}

export type Trouble = Readonly<{ source: string; type: string; since: string; title: string }>
export type MemberSources = Readonly<{
  held: HeldRefs
  programmable(tenant: TenantId, endpoint: string): Promise<boolean>
  discovery(): Pick<ActionDiscovery<unknown>, 'current' | 'eventTypes' | 'refresh'> | undefined
  person(asker: Asker, tenant: TenantId): Promise<boolean>
  troubles(tenant: string): Promise<readonly Trouble[] | null>
  /** How long a refresh on waking may wait for the endpoint to connect. */
  connectBound: Millis
  connection?(access: Access<unknown>, ref: EndpointRef): Promise<ConnectionState | undefined>
}>

const DOWN = 'omne.source-down'
function watchingOf(troubles: readonly Trouble[] | null, source: string): Watching | undefined {
  if (troubles === null) return undefined
  const down = troubles
    .filter(each => each.source === source && each.type === DOWN)
    .sort((a, b) => (a.since < b.since ? -1 : 1))[0]
  return down === undefined
    ? { state: 'watching' }
    : { state: 'interrupted', since: down.since as Instant, reason: down.title }
}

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

async function watched(sources: MemberSources, tenant: string, source: string | null) {
  const watching = source === null ? undefined : watchingOf(await sources.troubles(tenant), source)
  return watching === undefined ? {} : { watching }
}

/** A listing that was taken while no connection stands now: what is known of the endpoint is from then. */
function unreachableOf(
  catalog: CatalogView,
  connection: ConnectionState | undefined,
): Pick<EndpointFacts, 'unreachable'> {
  const failing = connection?.kind === 'lost' || connection?.kind === 'degraded'
  if (catalog.kind !== 'acquired' || (catalog.basisCurrent !== 'no-connection' && !failing))
    return {}
  const listedAt = catalog.freshness.acquiredAt as Instant
  if (connection?.kind === 'lost')
    return {
      unreachable: { reason: `the connection to it was lost (${connection.reason})`, listedAt },
    }
  if (connection?.kind === 'degraded')
    return {
      unreachable: {
        reason: `it did not answer the last time it was asked (${connection.reason})`,
        listedAt,
      },
    }
  const reason = 'no connection to it stands now; it connects when it is next used or refreshed'
  return { unreachable: { reason, listedAt } }
}

export function mcpMemberRefresh(sources: MemberSources): NonNullable<McpMemberPorts['refresh']> {
  return async (asker, endpoint) => {
    const tenant = tenantCodec.parse(asker.tenant)
    const discovery = sources.discovery()
    const held = tenant.ok ? await sources.held(tenant.value) : undefined
    if (!tenant.ok || discovery === undefined || held === undefined || 'failure' in held)
      return false
    const ref = held.ok.find(each => each.name === endpoint)
    if (ref === undefined) return false
    const access = { principal: asker.principal, tenant: tenant.value }
    const listed = await discovery.refresh(access, { ref, connectBound: sources.connectBound })
    // A refresh another one overtook leaves a listing just as fresh; cancelled or incomplete, it was not listed again.
    return (
      'ok' in listed && (listed.ok.kind === 'published' || listed.ok.reason.kind === 'superseded')
    )
  }
}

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
    const [catalog, events, open, person, connection] = await Promise.all([
      discovery.current(access, ref),
      discovery.eventTypes(access, ref),
      sources.programmable(tenant.value, endpoint),
      sources.person(asker, tenant.value),
      sources.connection?.(access, ref).catch(() => undefined),
    ])
    const programmable = open || person
    if ('failure' in catalog)
      return catalog.failure.kind === 'not-available-to-you' ? { kind: 'not-found' } : UNKNOWN
    const types = 'ok' in events && events.ok.kind === 'acquired' ? offered(events.ok.types) : []
    const source = types.length === 0 ? null : sourceNameOf(ref)
    const facts: EndpointFacts = {
      tool: `${MCP_SOURCE_PREFIX}${endpoint}`,
      source,
      usable:
        catalog.ok.kind === 'acquired'
          ? { ok: true }
          : { ok: false, reason: 'its actions have not been listed yet; refresh the endpoint' },
      programmable,
      ...(await watched(sources, asker.tenant, source)),
      ...unreachableOf(catalog.ok, connection),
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
