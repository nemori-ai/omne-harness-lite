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
import { givesIn, objectOf, oneLine, onlyListed, type ServiceAction } from './im-service-shape.ts'

type Services = ReturnType<ImHost['services']>
type Service = Extract<Awaited<ReturnType<Services['list']>>, { kind: 'read' }>['value'][number]
type ServiceField = ServiceAction['takes'][number]
type ServiceAnswer = Awaited<ReturnType<Services['ask']>>
const plain = (value: JsonValue): unknown => JSON.parse(writeJsonText(value))

const TYPES: Readonly<Record<string, ServiceField['type']>> = {
  string: 'text',
  number: 'number',
  integer: 'number',
  boolean: 'flag',
}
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
/** An action as the person is shown it, and the shape its service declares of what comes back. */
type Known = Readonly<{ action: ServiceAction; gives: unknown }>
const actionOf = (action: string, says: unknown, takes: unknown, gives: unknown): Known => ({
  action: {
    action,
    says: oneLine(says),
    takes: takesIn(takes),
    gives: givesIn(gives),
    seen: canonicalDigest([action, says ?? null, takes ?? null, gives ?? null]),
  },
  gives,
})
const ofEndpoint = ({ name, lastLawful }: KnownAction): Known => {
  const { description, title, inputSchema, outputSchema } =
    objectOf(plain(lastLawful.definition)) ?? {}
  return actionOf(name, description ?? title, inputSchema, outputSchema)
}

/** A tool of a Plugin can be opened where it says programs may call it, and works in no directory. */
function ofTool({ definition }: ToolSourceEntry): readonly Known[] {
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

/** The actions of every endpoint the tenant adopted, as each endpoint wrote them; one whose actions cannot be read now is not in it. */
async function endpointActions(
  ctx: Context,
  asker: Access<unknown>,
): Promise<ReadonlyMap<string, readonly Known[]>> {
  const adopted = await ctx.get(mcpAdoptionViewKey, false)?.endpoints(asker, null)
  const discovery = ctx.get(mcpActionDiscoveryKey, false)
  if (adopted === undefined || 'failure' in adopted || discovery === undefined) return new Map()
  const read = adopted.ok.map(async ({ ref }) => {
    const view = await discovery.current(asker, ref)
    return 'ok' in view && view.ok.kind === 'acquired'
      ? [[`${MCP_SOURCE_PREFIX}${ref.name}`, view.ok.actions.map(ofEndpoint)] as const]
      : []
  })
  return new Map((await Promise.all(read)).flat())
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
      const known = isEndpoint(tool) ? (endpoints.get(tool) ?? []) : ofTool(entry)
      const actions = known.map(({ action }) => action)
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
function wordsOf(result: unknown): string | null {
  const { text, truncated } = objectOf(result) ?? {}
  if (typeof text !== 'string' || truncated === true) return null
  const from = text.indexOf(PEER_TEXT_BEGIN)
  const to = text.lastIndexOf(PEER_TEXT_END)
  return from === -1 || to < from ? text : text.slice(from + PEER_TEXT_BEGIN.length, to).trim()
}
const STRUCTURED = 'structured content: '
function dataIn(words: string | null): unknown {
  const at = words?.lastIndexOf(STRUCTURED) ?? -1
  try {
    return JSON.parse((at === -1 ? words : words?.slice(at + STRUCTURED.length)) ?? '')
  } catch {
    return undefined
  }
}
type Called = Extract<CallOutcome, { kind: 'called' }>
/** Where it is declared what comes back, that and nothing beside it; else what was said, as it was said. */
function saidIn({ result, value }: Called, { action, gives }: Known): string | null {
  const words = value === undefined ? wordsOf(result) : null
  if (action.gives === null)
    return value === undefined || typeof value === 'string'
      ? (value ?? words)
      : JSON.stringify(value)
  const kept = onlyListed(gives, value === undefined ? dataIn(words) : value)
  return kept === undefined ? null : JSON.stringify(kept)
}
const WORDS = 16_384
function answerOf(outcome: CallOutcome, known: Known): ServiceAnswer {
  if (outcome.kind !== 'called') return { kind: outcome.kind === 'refused' ? 'failed' : 'away' }
  const { failed } = objectOf(outcome.result) ?? {}
  const text = failed === undefined ? saidIn(outcome, known) : null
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
      if (actions === undefined) return { kind: 'away' }
      const known = actions.find(each => each.action.action === action)
      if (known?.action.seen !== seen) return { kind: 'changed' }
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
      return Promise.race([asked.then(outcome => answerOf(outcome, known)), late]).finally(() =>
        over.abort(),
      )
    },
  }
}
