import type { FactSource, PiChatBinding, PiFamily } from '@omne-harness/pi-ai-transport'
import {
  byteLimitOf,
  defineGatewayFamily,
  requestLimitsOf,
  type EffortsOf,
  type GatewayFamilyConfig,
} from '@omne-harness/pi-ai-transport/family-kit'
import { bindMessages } from '@omne-harness/pi-ai-transport/messages'
import type { TiktokenExecutor, TiktokenResources } from '@omne-harness/tokenizer-tiktoken'
import { createAnthropicMeter } from './meter.ts'
import { ANTHROPIC_OWNER } from './owner.ts'
import { effortsOf } from './profiles.ts'
import type { AnthropicRecord } from './record.ts'
import { ANTHROPIC_RECORDS } from './records.ts'

/** Kept out of the records: it changes no request, and a changed record asks for its real-model measurements again. */
export const HISTORY_PER_EFFORT = {
  measuredAt: '2026-12-10',
  evidence: 'packages/model/pi-ai-anthropic/tests/fixtures/observations/effort-change.json',
  note: 'three journeys on claude-haiku-5.5: a forked session whose first request named an effort its source did not read the tools and the system alone, and one that named none read all its source left',
} as const satisfies FactSource

export type AnthropicFamilyConfig = GatewayFamilyConfig &
  Readonly<{ tokenizer: TiktokenResources; executor: Pick<TiktokenExecutor, 'acquire'> }>

/** A family of the Messages engine and the Anthropic meter over the given records, published under the given owner. */
export function defineAnthropicFamily(
  owner: string,
  records: readonly AnthropicRecord[],
  config: AnthropicFamilyConfig,
  efforts: EffortsOf<AnthropicRecord>,
): PiFamily<PiChatBinding> {
  return defineGatewayFamily({
    owner,
    title: 'Anthropic',
    records,
    config,
    bind(record, { supplier, tokenizer, release, reader }) {
      const imageBytes = byteLimitOf(record, 'image-bytes')
      return bindMessages({
        record,
        bindingEfforts: efforts(record),
        supplier,
        meter: createAnthropicMeter(owner, record, tokenizer, config.margin),
        limits: config.limits,
        ...(imageBytes === undefined ? {} : { imageBytes }),
        ...requestLimitsOf(record),
        historyPerEffort: HISTORY_PER_EFFORT,
        release,
        ...(reader === undefined ? {} : { reader }),
      })
    },
  })
}

export function createAnthropicFamily(config: AnthropicFamilyConfig): PiFamily<PiChatBinding> {
  return defineAnthropicFamily(ANTHROPIC_OWNER, ANTHROPIC_RECORDS, config, effortsOf)
}
