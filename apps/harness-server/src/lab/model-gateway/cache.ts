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
/** The same in tokens; `written` is undefined where the upstream caches by itself and reports no write. */
export type CacheUsage = Readonly<{ prompt: number; read: number; written: number | undefined }>
export type GatewayCache = Readonly<{
  take(request: Readonly<{ path: string; rawBody: string }>, now: number): Taken | null
}>

/** The cache key of a request: its model, and one key for every request that names none. */
function modelOf(entries: readonly JsonEntry[]): string {
  const model = entries.find(entry => entry.key === 'model')?.value
  return model?.kind === 'string' ? model.value : ''
}

/** One cache for each model: the Messages interface caches by the marks of a request, every other by itself. */
export function createGatewayCache(make: () => UpstreamCache = createUpstreamCache): GatewayCache {
  const upstreams = new Map<string, UpstreamCache>()
  return {
    take(request, now) {
      const read = readJsonText(request.rawBody, LIMITS)
      if (read.kind !== 'ok' || read.value.kind !== 'object') return null
      const wire = wireBlocks(read.value)
      if (wire === null) return null
      const model = modelOf(read.value.entries)
      const upstream = upstreams.get(model) ?? make()
      upstreams.set(model, upstream)
      const explicit = wireOf(interfacePath(request.path, request.rawBody)) === 'messages'
      const reading = upstream.send(
        explicit ? { wire, now } : { wire, now, automatic: AUTOMATIC_LIFETIME },
      )
      return { wire, reading, explicit }
    },
  }
}

export function usageOf(taken: Taken): CacheUsage {
  const tokensAt = (at: number): number =>
    Math.floor(Number(taken.wire.bytesAt(at)) / BYTES_TO_A_TOKEN)
  const read = tokensAt(taken.reading.read)
  const last = taken.reading.written.at(-1)
  const written = last === undefined ? 0 : tokensAt(last.at) - read
  return {
    prompt: tokensAt(taken.wire.summary.blocks),
    read,
    written: taken.explicit ? written : undefined,
  }
}
