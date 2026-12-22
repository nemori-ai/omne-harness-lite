import type { CacheMode } from '../cache-mode.ts'
import type { TokenPrice } from '../token-price.ts'
import type { FileWire } from '../media.ts'
import type { JsonValue } from '@omne-harness/json-text'
import type { ProfileReplay } from '@omne-harness/model-contract'
import type { PiModelRecordHead } from '../family-table.ts'
import type {
  ChatCompletionsLimits,
  ExtensionRule,
  ParameterTable,
  ServingPin,
} from '../chat-completions/vocabulary.ts'

/** How a request of the record is written on the Responses interface. */
export type ResponsesWire = Readonly<{
  system: 'developer' | 'instructions'
  /** Automatic caching goes with a session key; a breakpoint that moves each turn never hit, so marks are not written. */
  cache: CacheMode
  image: Readonly<{ mediaTypes: readonly string[] }> | null
  voice?: Readonly<{ mediaTypes: readonly string[] }>
  video?: Readonly<{ read: 'client' }>
  file?: FileWire
  reasoning: Readonly<{ summary: 'auto' | null }>
  toolNames: Readonly<{ rule: 'underscore/1'; maxLength: number }>
}>

/** What the model refuses that the parameter table does not already say. */
export type ResponsesAccepts = Readonly<{
  forcedToolChoice: boolean
  endsWithAssistant: boolean
}>

export type ResponsesRecord = PiModelRecordHead &
  Readonly<{
    engine: 'responses'
    /** The upstream a gateway must route to; null when the provider serves the model itself. */
    serving: ServingPin | null
    wire: ResponsesWire
    parameters: ParameterTable
    extensions: readonly ExtensionRule[]
    accepts: ResponsesAccepts
    usage?: Readonly<{ cacheWrite: 'omitted-at-zero' }>
    price?: TokenPrice
    replay: Readonly<{
      declaration: ProfileReplay
      formats: Readonly<{ produces: string; accepts: readonly string[] }>
      binding: 'prefix' | 'none'
    }>
  }>

export type ResponsesLimits = ChatCompletionsLimits

/** An output item as the reasoning state keeps it; text and calls stay in the reply's blocks. */
export type ItemEntry =
  | Readonly<{ type: 'reasoning'; item: JsonValue }>
  | Readonly<{ type: 'message'; id: string; parts: number; phase: string | null }>
  | Readonly<{ type: 'function_call'; id: string; callId: string }>
  | Readonly<{ type: VideoItemType; id: string; callId: string; item: JsonValue }>

export type VideoItemType = 'video_read_call' | 'video_metadata_call'

/** A phase is kept as the interface wrote it when it is a word, and is otherwise absent. */
export const PHASE = /^[a-z_]{1,64}$/
