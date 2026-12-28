import type {
  Adoption,
  LiveCounting,
  LiveLimits,
  LiveMediaVia,
  ModelModality,
  ModelProfileDefinition,
} from '@omne-harness/model-contract'
import { countTexts, type TokenizerSource } from '@omne-harness/model-contract/provider'
import type { LiveEndpoint } from '../config.ts'
import type { AppendLimit } from '../live/outbox.ts'
import type { PiLiveBinding } from '../family.ts'
import {
  defineFamily,
  recordAdoption,
  recordProvider,
  type PiFamily,
  type PiModelRecordHead,
} from '../family-table.ts'

/** One limit of a live session and where it was measured or read. */
export type LiveRecordLimit = Readonly<{ max: string; evidence: string }>

/** One way the voice of a session can go, and the measurement that stands behind it. */
export type LiveRecordWay = Readonly<{ via: LiveMediaVia; evidence: string }>

/** A live record: where it is served, what it takes and gives, its voices, audio and limits, and the evidence. */
export type LiveRecord = PiModelRecordHead &
  Readonly<{
    live: Readonly<{
      media: readonly [LiveRecordWay, ...LiveRecordWay[]]
      voices: readonly string[]
      audioFormats: readonly [string, ...string[]]
      maxSessionSeconds: string | null
      limits: Readonly<Record<keyof LiveLimits, LiveRecordLimit>>
      counting: LiveCounting & Readonly<{ evidence: string }>
      /** It answers the questions of a request, by this measurement; absent, it answers none. */
      asks?: Readonly<{ evidence: string }>
    }>
    profile: Readonly<{
      input: readonly [ModelModality, ...ModelModality[]]
      output: readonly [ModelModality, ...ModelModality[]]
      evidence: string
    }>
  }>

/** A family of live records on one interface. A record is data: binding one holds no resource. */
export function defineLiveFamily(
  spec: Readonly<{
    owner: string
    endpoint: LiveEndpoint
    records: readonly LiveRecord[]
    tokenizers: TokenizerSource
  }>,
): PiFamily<PiLiveBinding> {
  const { owner, endpoint, records, tokenizers } = spec
  const appendOf = ({ live: { limits, counting } }: LiveRecord): AppendLimit => ({
    most: Number(limits.commandTokens.max),
    async count(text) {
      const counted = await countTexts(tokenizers, counting.tokenizer, [text])
      return 'ok' in counted ? (counted.ok[0] ?? null) : null
    },
  })
  return defineFamily({
    owner,
    records,
    acquire: async (record, supplier) => ({
      ok: Object.freeze({
        supplier,
        adoption: recordAdoption(owner, record),
        endpoint,
        append: appendOf(record),
        release: async () => {},
      }),
    }),
  })
}

function limitsOf(limits: LiveRecord['live']['limits']): LiveLimits {
  const { instructionsTokens, historyMessages, historyTokens, commandTokens } = limits
  return {
    instructionsTokens: instructionsTokens.max,
    historyMessages: historyMessages.max,
    historyTokens: historyTokens.max,
    commandTokens: commandTokens.max,
  }
}

function viasOf(ways: LiveRecord['live']['media']): ModelProfileDefinition<'live'>['media'] {
  const [first, ...rest] = ways
  return [first.via, ...rest.map(way => way.via)]
}

/** The official profile of every current live record. */
export function officialLiveProfilesOf(
  owner: string,
  records: readonly LiveRecord[],
  input: Readonly<{ retryPolicy: Adoption }>,
): readonly ModelProfileDefinition<'live'>[] {
  return records
    .filter(record => record.status === 'current')
    .map(record => ({
      kind: 'live',
      suppliers: [
        {
          adoption: recordAdoption(owner, record),
          provider: recordProvider(record),
          model: record.route.model,
        },
      ],
      fallback: false,
      media: viasOf(record.live.media),
      input: record.profile.input,
      output: record.profile.output,
      voices: record.live.voices,
      audioFormats: record.live.audioFormats,
      maxSessionSeconds: record.live.maxSessionSeconds,
      limits: limitsOf(record.live.limits),
      counting: {
        tokenizer: record.live.counting.tokenizer,
        perMessage: record.live.counting.perMessage,
      },
      ...(record.live.asks === undefined ? {} : { asks: true as const }),
      retryPolicy: input.retryPolicy,
    }))
}
