import { readJsonText, type JsonEntry, type JsonLimits } from '@omne-harness/json-text'
import { wireBlocks, type WireBlocks } from '@omne-harness/pi-ai-transport'
import {
  createUpstreamCache,
  type SimulatedReading,
  type UpstreamCache,
} from '@omne-harness/pi-ai-transport/simulated'
import { wireOf } from './chat-frames.ts'
import { interfacePath } from './wire.ts'

const WHOLE = Number.MAX_SAFE_INTEGER
const LIMITS: JsonLimits = {
  maxBytes: WHOLE,
  maxDepth: 256,
  maxItems: WHOLE,
  maxMembers: WHOLE,
  maxStringLength: WHOLE,
  maxNumberLength: 64,
}
// What an upstream that caches by itself keeps a prefix for, in seconds: no measurement stands behind this number.
const AUTOMATIC_LIFETIME = 300
const BYTES_TO_A_TOKEN = 4

/** What the upstream read and wrote of one request, in block positions of the cut Model itself makes. */
export type Taken = Readonly<{ wire: WireBlocks; reading: SimulatedReading; explicit: boolean }>
/** The same in tokens; an upstream that caches by itself reports a write of nothing, as the recorded ones do. */
export type CacheUsage = Readonly<{ prompt: number; read: number; written: number }>
export type GatewayCache = Readonly<{
  take(
    request: Readonly<{ path: string; rawBody: string }>,
    now: number,
    answeredAt?: number,
  ): Taken | null
}>

function effortOf(entries: readonly JsonEntry[]): string | null {
  const config = entries.find(entry => entry.key === 'output_config')?.value
  if (config?.kind !== 'object') return null
  const effort = config.entries.find(entry => entry.key === 'effort')?.value
  return effort?.kind === 'string' ? effort.value : null
}

function modelOf(entries: readonly JsonEntry[]): string {
  const model = entries.find(entry => entry.key === 'model')?.value
  return model?.kind === 'string' ? model.value : ''
}

/** The gateway has the body alone: a first message in the role of a system prompt is one, unless the body states it elsewhere. */
function systemMessagesOf(entries: readonly JsonEntry[]): number {
  const at = (...keys: readonly string[]) => entries.find(entry => keys.includes(entry.key))?.value
  const history = at('messages', 'input')
  const first = history?.kind === 'array' ? history.items[0] : undefined
  if (at('system', 'instructions') !== undefined || first?.kind !== 'object') return 0
  const role = first.entries.find(entry => entry.key === 'role')?.value
  return role?.kind === 'string' && (role.value === 'system' || role.value === 'developer') ? 1 : 0
}

/** One cache for each model: the Messages interface caches by the marks of a request, every other by itself. */
export function createGatewayCache(make: () => UpstreamCache = createUpstreamCache): GatewayCache {
  const upstreams = new Map<string, UpstreamCache>()
  return {
    take(request, now, answeredAt = now) {
      const read = readJsonText(request.rawBody, LIMITS)
      if (read.kind !== 'ok' || read.value.kind !== 'object') return null
      const wire = wireBlocks(read.value, systemMessagesOf(read.value.entries))
      if (wire === null) return null
      const model = modelOf(read.value.entries)
      const upstream = upstreams.get(model) ?? make()
      upstreams.set(model, upstream)
      const explicit = wireOf(interfacePath(request.path, request.rawBody)) === 'messages'
      const reading = upstream.send(
        explicit
          ? { wire, now, answeredAt, effort: effortOf(read.value.entries) }
          : { wire, now, answeredAt, automatic: AUTOMATIC_LIFETIME },
      )
      return { wire, reading, explicit }
    },
  }
}

const tokensAt = (wire: WireBlocks, at: number): number =>
  Math.floor(Number(wire.bytesAt(at)) / BYTES_TO_A_TOKEN)

export function usageOf(taken: Taken): CacheUsage {
  const { wire, reading } = taken
  const read = tokensAt(wire, reading.read)
  const last = reading.written.at(-1)
  const written = last === undefined ? 0 : tokensAt(wire, last.at) - read
  return {
    prompt: tokensAt(wire, wire.summary.blocks),
    read,
    written: taken.explicit ? written : 0,
  }
}

/** A request on the wire, in tokens; `marked` is what its last mark leaves upstream, `best` the longest live entry it began with. */
export type WireShape = Readonly<{
  tokens: number
  tools: number
  fixed: number
  marked: number
  best: number
}>

export function shapeOf(taken: Taken): WireShape {
  const { wire, explicit, reading } = taken
  const { blocks, tools, system, marks } = wire.summary
  const last = explicit ? marks.reduce((most, mark) => Math.max(most, mark.at), 0) : blocks
  return {
    tokens: tokensAt(wire, blocks),
    tools: tokensAt(wire, tools.blocks),
    fixed: tokensAt(wire, system.blocks),
    marked: tokensAt(wire, last),
    best: tokensAt(wire, reading.best),
  }
}
