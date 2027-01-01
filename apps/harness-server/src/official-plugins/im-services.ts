import type { Context } from '@deepseek-ai/cordis'
import type { CallOutcome, Json } from '@omne-harness/drb-contract'
import type { ImHost } from '@omne-harness/im-plugin/cordis'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { access, tenantCodec, type Access } from '@omne-harness/legal-identity'
import { MCP_SOURCE_PREFIX, PEER_TEXT_BEGIN, PEER_TEXT_END } from '@omne-harness/mcp-bridge'
import type { KnownAction } from '@omne-harness/mcp-contract'
import { mcpActionDiscoveryKey, mcpAdoptionViewKey } from '@omne-harness/mcp-cordis-contract/cordis'
import { sleep } from '@omne-harness/time-source'
import { canonicalDigest } from '@omne-harness/tool'
import type { ToolSourceEntry } from '@omne-harness/tool-contract/provider'
import { toolEntrySourcesKey } from '@omne-harness/tool-cordis-contract/cordis'
import { runTimeOf } from '../entry/time.ts'
import { entrySourceScope, listedEntry } from '../entry/tool-entry-sources.ts'
import { tenantCallsKey } from '../rows/drb-session/tenant-calls-service.ts'
import { assetGateLevel } from '../rows/mcp/plugin-gate-level.ts'

type Services = ReturnType<ImHost['services']>
type Service = Extract<Awaited<ReturnType<Services['list']>>, { kind: 'read' }>['value'][number]
type ServiceAction = Service['actions'][number]
type ServiceField = ServiceAction['takes'][number]
type ServiceAnswer = Awaited<ReturnType<Services['ask']>>
type Schema = Readonly<Record<string, unknown>>
const objectOf = (value: unknown): Schema | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Schema) : null
const plain = (value: JsonValue): unknown => JSON.parse(writeJsonText(value))

const SAID = 400
const oneLine = (value: unknown): string =>
  typeof value === 'string' ? [...value.replace(/\s+/gu, ' ').trim()].slice(0, SAID).join('') : ''

const TYPES: Readonly<Record<string, ServiceField['type']>> = {
  string: 'text',
  number: 'number',
  integer: 'number',
  boolean: 'flag',
}
/** What an action takes, field by field. What is no word, number or yes and no can be written, and not left open. */
function takesIn(schema: unknown): readonly ServiceField[] {
  const properties = objectOf(objectOf(schema)?.['properties']) ?? {}
  const required = objectOf(schema)?.['required']
  return Object.entries(properties).map(([field, declared]) => {
    const { type, description } = objectOf(declared) ?? {}
    return {
      field,
      says: oneLine(description),
      type: TYPES[String(type)] ?? 'other',
      needed: Array.isArray(required) && required.includes(field),
    }
  })
}
const DEEP = 4
/** What comes back, every field of it down to where it gets too deep to read. Null: the service does not say. */
function givesIn(schema: unknown, at = '', depth = 0): ServiceAction['gives'] {
  const declared = objectOf(schema)
  const items = objectOf(declared?.['items'])
  if (items !== null) return givesIn(items, `${at}[]`, depth)
  const properties = objectOf(declared?.['properties'])
  if (properties === null || depth >= DEEP) return at === '' ? null : []
  return Object.entries(properties).flatMap(([name, inner]) => {
    const field = at === '' ? name : `${at}.${name}`
    const says = oneLine(objectOf(inner)?.['description'])
    return [{ field, says }, ...(givesIn(inner, field, depth + 1) ?? [])]
  })
}

const actionOf = (
  action: string,
  says: unknown,
  takes: unknown,
  gives: unknown,
): ServiceAction => ({
  action,
  says: oneLine(says),
  takes: takesIn(takes),
  gives: givesIn(gives),
  seen: canonicalDigest([action, says ?? null, takes ?? null, gives ?? null]),
})
const ofEndpoint = ({ name, lastLawful }: KnownAction): ServiceAction => {
  const { description, title, inputSchema, outputSchema } =
    objectOf(plain(lastLawful.definition)) ?? {}
  return actionOf(name, description ?? title, inputSchema, outputSchema)
}

/** A tool of a Plugin can be opened where it says programs may call it, and works in no directory. */
function ofTool({ definition }: ToolSourceEntry): readonly ServiceAction[] {
  const { programmable, declarations } = definition
  if (definition.kind !== 'commands' || programmable !== true || declarations.environment !== null)
    return []
  return definition.commands.flatMap(({ name, summary, parameters, returns, program }) => {
    if (parameters.kind !== 'declared' || program?.kind !== 'open') return []
    const gives = returns.program.kind === 'json' ? plain(returns.program.definition.schema) : null
    return [actionOf(name, summary, plain(parameters.value.schema), gives)]
  })
}

const isEndpoint = (tool: string): boolean => tool.startsWith(MCP_SOURCE_PREFIX)
const nameOf = (tool: string): string =>
  isEndpoint(tool) ? tool.slice(MCP_SOURCE_PREFIX.length) : tool

/** The actions of every endpoint the tenant adopted, as each endpoint wrote them. */
async function endpointActions(
  ctx: Context,
  asker: Access<unknown>,
): Promise<ReadonlyMap<string, readonly ServiceAction[]>> {
  const adopted = await ctx.get(mcpAdoptionViewKey, false)?.endpoints(asker, null)
  const discovery = ctx.get(mcpActionDiscoveryKey, false)
  if (adopted === undefined || 'failure' in adopted || discovery === undefined) return new Map()
  const read = adopted.ok.map(async ({ ref }) => {
    const view = await discovery.current(asker, ref)
    const known = 'ok' in view && view.ok.kind === 'acquired' ? view.ok.actions : []
    return [`${MCP_SOURCE_PREFIX}${ref.name}`, known.map(ofEndpoint)] as const
  })
  return new Map(await Promise.all(read))
}

async function listed(ctx: Context, asker: Access<unknown>): Promise<readonly Service[]> {
  const sources = ctx.get(toolEntrySourcesKey, false)?.sources(entrySourceScope(asker)) ?? []
  const read = await Promise.all(sources.map(source => source.list(asker)))
  if (read.some(each => 'failure' in each)) throw new Error('the services cannot all be read now')
  const all = read.flatMap(each => ('ok' in each ? [each.ok] : []))
  const endpoints = await endpointActions(ctx, asker)
  const ready = all
    .flatMap(({ entries }) => entries)
    .flatMap((entry): readonly Service[] => {
      const { name: tool } = entry.definition
      const actions = isEndpoint(tool) ? (endpoints.get(tool) ?? []) : ofTool(entry)
      const reach = entry.availability.kind === 'available' ? 'ready' : 'away'
      return actions.length === 0 ? [] : [{ tool, name: nameOf(tool), reach, actions }]
    })
  const away = all
    .flatMap(({ withheld = [] }) => withheld)
    .filter(({ name }) => isEndpoint(name))
    .map(({ name }) => ({ tool: name, name: nameOf(name), reach: 'away', actions: [] }) as const)
  return [...ready, ...away]
}

/** What the service said, without what the tool put round it. */
function wordsOf({ result, value }: Extract<CallOutcome, { kind: 'called' }>): string | null {
  if (value !== undefined) return typeof value === 'string' ? value : JSON.stringify(value)
  const { text, truncated } = objectOf(result) ?? {}
  if (typeof text !== 'string' || truncated === true) return null
  const from = text.indexOf(PEER_TEXT_BEGIN)
  const to = text.lastIndexOf(PEER_TEXT_END)
  return from === -1 || to < from ? text : text.slice(from + PEER_TEXT_BEGIN.length, to).trim()
}
const WORDS = 16_384
function answerOf(outcome: CallOutcome): ServiceAnswer {
  if (outcome.kind !== 'called') return { kind: outcome.kind === 'refused' ? 'failed' : 'away' }
  const { failed } = objectOf(outcome.result) ?? {}
  const text = failed === undefined ? wordsOf(outcome) : null
  return text === null || text.length > WORDS ? { kind: 'failed' } : { kind: 'answered', text }
}

const WHY = 'a colleague asked on the company IM, and the person opened this look for them'
const WAIT_MS = 30_000

/** The services the person linked, seen and asked as the person the tenant is. No session of theirs is in it, and no judgement of a session either: what they forbade of the service itself is read here. */
export const servicesOf: ImHost['services'] = ctx => {
  const askerOf = (tenant: string): Access<unknown> | null => {
    const legal = tenantCodec.parse(tenant)
    if (!legal.ok) return null
    const principal = ctx.get(tenantCallsKey, false)?.principalOf(legal.value)
    return principal === undefined ? null : access(principal, legal.value)
  }
  return {
    async list(tenant) {
      const asker = askerOf(tenant)
      if (asker === null) return { kind: 'unavailable' }
      return { kind: 'read', value: await listed(ctx, asker) }
    },
    async ask(tenant, { tool, action, seen }, args) {
      const asker = askerOf(tenant)
      const calls = ctx.get(tenantCallsKey, false)
      if (asker === null || calls === undefined) return { kind: 'away' }
      const entry = await listedEntry(ctx, asker, tool)
      if (typeof entry === 'string') return { kind: 'away' }
      const { capability, definition } = entry
      const actions = isEndpoint(tool)
        ? (await endpointActions(ctx, asker)).get(tool)
        : ofTool(entry)
      if (actions?.find(each => each.action === action)?.seen !== seen) return { kind: 'changed' }
      const commands = definition.kind === 'commands' ? definition.commands : []
      const release = commands.find(({ name }) => name === action)?.release
      const gate = release && 'gate' in release ? release.gate : undefined
      if (gate === undefined) return { kind: 'denied' }
      const level =
        gate === null ? 'auto' : await assetGateLevel(ctx, asker.tenant, capability, gate)
      if (level === 'deny') return { kind: 'denied' }
      if (level === 'unknown') return { kind: 'away' }
      const asked = calls.callNowhere(asker.tenant, { tool, command: action }, args as Json, WHY)
      const over = new AbortController()
      const late = sleep(runTimeOf(ctx), WAIT_MS, over.signal).then((): ServiceAnswer => ({
        kind: 'away',
      }))
      return Promise.race([asked.then(answerOf), late]).finally(() => over.abort())
    },
  }
}
