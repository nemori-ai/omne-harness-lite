import type {
  Adoption,
  LiveLimits,
  LiveMediaVia,
  ModelModality,
  ModelProfileDefinition,
} from '@omne-harness/model-contract'
import type { DecisionsEndpoint, LiveEndpoint } from '../config.ts'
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
      /** It answers the questions of a request, by this measurement; absent, it answers none. */
      asks?: Readonly<{
        evidence: string
        decisionsModel?: string
        decisionsEndpoint?: DecisionsEndpoint
      }>
    }>
    profile: Readonly<{
      input: readonly [ModelModality, ...ModelModality[]]
      output: readonly [ModelModality, ...ModelModality[]]
      evidence: string
    }>
  }>

/** A family of live records on one interface. A record is data: binding one holds no resource. */
export function defineLiveFamily(
  spec: Readonly<{ owner: string; endpoint: LiveEndpoint; records: readonly LiveRecord[] }>,
): PiFamily<PiLiveBinding> {
  const { owner, endpoint, records } = spec
  return defineFamily({
    owner,
    records,
    acquire: async (record, supplier) => {
      const asks = record.live.asks
      const decisions =
        asks?.decisionsModel !== undefined && asks.decisionsEndpoint !== undefined
          ? Object.freeze({ model: asks.decisionsModel, endpoint: asks.decisionsEndpoint })
          : undefined
      return {
        ok: Object.freeze({
          supplier,
          adoption: recordAdoption(owner, record),
          endpoint,
          ...(decisions === undefined ? {} : { decisions }),
          release: async () => {},
        }),
      }
    },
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
      ...(record.live.asks === undefined ? {} : { asks: true as const }),
      retryPolicy: input.retryPolicy,
    }))
}
