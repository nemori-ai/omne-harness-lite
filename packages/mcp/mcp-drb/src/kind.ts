import {
  settledOnWake,
  NO_CONTRIBUTION,
  type Asker,
  type Availability,
  type Bound,
  type ChangesAnswer,
  type Json,
  type OperationSpec,
  type Resolved,
  type ResourceKind,
  type Instant,
  type ResourceRef,
  type Watching,
} from '@omne-harness/drb-contract'
import { isEndpointName } from '@omne-harness/mcp-contract'

export const MCP_ENDPOINT_KIND = 'mcp.endpoint'

type JsonObject = { readonly [key: string]: Json }

export type McpAction = Readonly<{
  name: string
  summary: string
  parameters: readonly string[]
  schema: Json
}>
/** `type` is the event type of the endpoint's notification source this kind is told as: a kind without one cannot be subscribed to. */
export type McpEventKind = Readonly<{ name: string; attributes: readonly string[]; type?: string }>

export type EndpointFacts = Readonly<{
  tool: string
  source: string | null
  usable: Readonly<{ ok: true }> | Readonly<{ ok: false; reason: string }>
  /** The setting «program calls» of the endpoint: off, or unreadable, is false. A person who asks is not held to it: the row answers true for one. */
  programmable: boolean
  actions: readonly McpAction[]
  events: readonly McpEventKind[]
  watching?: Watching
  /** Set while the endpoint cannot be reached though its actions were listed before: why, and when that listing was taken. */
  unreachable?: Readonly<{ reason: string; listedAt: Instant }>
}>

export type EndpointLook =
  | Readonly<{ kind: 'found'; facts: EndpointFacts }>
  | Readonly<{ kind: 'not-found' }>
  | Readonly<{ kind: 'unavailable'; reason: string }>

/** What the kind asks of MCP: the endpoint of this name as this asker holds it, now. Not held, not eligible and absent are one answer. */
export type McpMemberPorts = Readonly<{
  look(asker: Asker, endpoint: string): Promise<EndpointLook>
  refresh?(asker: Asker, endpoint: string): Promise<boolean>
}>

type Scope = Readonly<Record<string, string>>
type Look =
  | Readonly<{ state: 'found'; name: string; scope: Scope; facts: EndpointFacts }>
  | Readonly<{ state: 'not-found' }>
  | Readonly<{ state: 'basis-unavailable'; reason: string }>

const NOT_FOUND = 'no such MCP endpoint, or you may not see it'
const WRITTEN =
  'an MCP endpoint with a scope: identity is the endpoint name, scope gives a text value to some parameters of its actions and events, or is left out for the whole endpoint: {"kind":"mcp.endpoint","identity":"mail","scope":{"thread":"t-42"}}'

/** The scope is an object of text values, or absent for the whole endpoint: anything else names no member. */
export function scopeOf(scope: Json | undefined): Scope | null {
  if (scope === undefined) return {}
  if (typeof scope !== 'object' || scope === null || Array.isArray(scope)) return null
  const entries = Object.entries(scope as JsonObject)
  return entries.every(([, value]) => typeof value === 'string')
    ? Object.fromEntries(entries as [string, string][])
    : null
}

const scopeText = (scope: Scope) =>
  Object.entries(scope)
    .map(([name, value]) => `${name}=${value}`)
    .join(', ')

async function lookAt(ports: McpMemberPorts, ref: ResourceRef, asker: Asker): Promise<Look> {
  const scope = scopeOf(ref.scope)
  if (!isEndpointName(ref.identity) || scope === null) return { state: 'not-found' }
  const look = await ports.look(asker, ref.identity).catch(
    (error: unknown) =>
      ({
        kind: 'unavailable',
        reason: `MCP could not be asked: ${error instanceof Error ? error.message : 'it threw'}`,
      }) as const,
  )
  if (look.kind === 'not-found') return { state: 'not-found' }
  if (look.kind === 'unavailable') return { state: 'basis-unavailable', reason: look.reason }
  return { state: 'found', name: ref.identity, scope, facts: look.facts }
}

function seen(look: Look): Extract<Look, { state: 'found' }> | null {
  if (look.state === 'basis-unavailable') throw new Error(look.reason)
  return look.state === 'found' ? look : null
}

const covers = (scope: Scope, names: readonly string[]) =>
  Object.keys(scope).every(name => names.includes(name))

function available(look: Look): Availability {
  if (look.state === 'not-found') return { state: 'unavailable', reason: NOT_FOUND }
  if (look.state === 'basis-unavailable') return look
  const told = listed(look)
  const { unreachable } = look.facts
  if (unreachable === undefined) return told
  return {
    state: 'basis-unavailable',
    reason: `the endpoint cannot be reached now: ${unreachable.reason}`,
    lastKnown: { state: told.state, at: unreachable.listedAt },
  }
}

type Told = Exclude<Availability, { state: 'basis-unavailable' }>
function listed(look: Extract<Look, { state: 'found' }>): Told {
  const { facts, scope } = look
  if (!facts.usable.ok)
    return {
      state: 'unavailable',
      reason: `the endpoint cannot be used now: ${facts.usable.reason}`,
    }
  const known = [
    ...new Set([
      ...facts.actions.flatMap(action => action.parameters),
      ...facts.events.flatMap(event => event.attributes),
    ]),
  ].sort()
  const strange = Object.keys(scope).filter(name => !known.includes(name))
  if (strange.length > 0)
    return {
      state: 'unavailable',
      reason: `no action or event of this endpoint takes ${strange.join(', ')}; its parameters are: ${known.join(', ') || 'none'}`,
    }
  if (!facts.programmable)
    return {
      state: 'missing',
      condition:
        'program calls of this endpoint are not allowed, and a DRB does its actions as program calls',
      next: 'allow program calls of this endpoint in the MCP settings',
    }
  return { state: 'ready' }
}

function unscoped(schema: Json, scope: Scope): Json {
  if (typeof schema !== 'object' || schema === null || Array.isArray(schema)) return schema
  const { properties, required, ...rest } = schema as JsonObject
  const bound = (name: string) => Object.hasOwn(scope, name)
  const kept =
    typeof properties === 'object' && properties !== null && !Array.isArray(properties)
      ? { properties: Object.fromEntries(Object.entries(properties).filter(([n]) => !bound(n))) }
      : {}
  const needed = Array.isArray(required)
    ? { required: required.filter(name => typeof name !== 'string' || !bound(name)) }
    : {}
  return { ...rest, ...kept, ...needed }
}

/** The scope's values go into the arguments; a different value the caller gives leaves the member. */
export function bindScope(input: Json, scope: Json | undefined): Bound {
  const fixed = scopeOf(scope)
  if (fixed === null) return { ok: false, reason: 'the scope of this member is not written right' }
  const given = input ?? {}
  if (typeof given !== 'object' || Array.isArray(given))
    return { ok: false, reason: 'the input is not an object of parameters' }
  for (const [name, value] of Object.entries(fixed)) {
    const said = (given as JsonObject)[name]
    if (said !== undefined && said !== value)
      return {
        ok: false,
        reason: `${name} is "${value}" in this member; ${JSON.stringify(said)} leaves its scope`,
      }
  }
  return { ok: true, arguments: { ...(given as JsonObject), ...fixed } }
}

function operationsOf(found: Extract<Look, { state: 'found' }>): readonly OperationSpec[] {
  const { facts, scope } = found
  return facts.actions
    .filter(action => covers(scope, action.parameters))
    .map(action => ({
      name: action.name,
      summary: action.summary,
      parameters: unscoped(action.schema, scope),
      target: { tool: facts.tool, command: action.name },
      bind: bindScope,
      effect: 'external',
    }))
}

function changesOf(found: Extract<Look, { state: 'found' }>): ChangesAnswer {
  const { facts, scope } = found
  if (facts.source === null || facts.events.length === 0)
    return { state: 'unsupported', reason: 'this endpoint declares no event kind' }
  const covered = facts.events.filter(event => covers(scope, event.attributes))
  if (covered.length === 0)
    return {
      state: 'unsupported',
      reason: `no event kind of this endpoint can be filtered by ${Object.keys(scope).join(', ')}`,
    }
  const filter = Object.fromEntries(
    Object.entries(scope).map(([name, value]) => [name, { equals: value }]),
  )
  const legacy = { state: 'observable', source: facts.source, filter: { filter } } as const
  const types = covered.flatMap(event => (event.type === undefined ? [] : [event.type]))
  if (types.length === 0 || facts.watching === undefined) return legacy
  const narrowed = Object.keys(filter).length === 0 ? {} : { filter }
  return {
    ...legacy,
    subscriptions: types.map(type => ({ type, scope: { kind: 'all' }, ...narrowed })),
    standing: facts.watching,
  }
}

export function createMcpEndpointKind(ports: McpMemberPorts): ResourceKind {
  return {
    title: 'MCP 接入点',
    reference: WRITTEN,
    async resolve(ref, asker): Promise<Resolved> {
      const look = await lookAt(ports, ref, asker)
      if (look.state !== 'found') return look
      const within = scopeText(look.scope)
      return {
        state: 'found',
        title: within === '' ? look.name : `${look.name} (${within})`,
        describe: within === '' ? `接入点 ${look.name}` : `接入点 ${look.name}，范围 ${within}`,
      }
    },
    availability: async (ref, asker) => available(await lookAt(ports, ref, asker)),
    async operations(ref, _role, asker) {
      const found = seen(await lookAt(ports, ref, asker))
      if (found === null) return { state: 'unsupported', reason: NOT_FOUND }
      const operations = operationsOf(found)
      return operations.length === 0
        ? {
            state: 'unsupported',
            reason: `no action of this endpoint takes every parameter of the scope (${scopeText(found.scope)})`,
          }
        : { state: 'supported', value: operations }
    },
    async changes(ref, asker) {
      const found = seen(await lookAt(ports, ref, asker))
      return found === null ? { state: 'unsupported', reason: NOT_FOUND } : changesOf(found)
    },
    contributes: async () => NO_CONTRIBUTION,
    async settle(ref, event, _drb, asker) {
      if (event !== 'wake') return { state: 'done' }
      const fresh = (await ports.refresh?.(asker, ref.identity).catch(() => false)) ?? true
      const now = settledOnWake(available(await lookAt(ports, ref, asker)))
      return fresh || (now.state === 'done' && now.verified === false)
        ? now
        : { state: 'done', verified: false, note: 'its actions could not be listed again' }
    },
  }
}
