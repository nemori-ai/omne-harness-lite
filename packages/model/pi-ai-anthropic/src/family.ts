import type { PiChatBinding, PiFamily } from '@omne-harness/pi-ai-transport'
import {
  byteLimitOf,
  defineGatewayFamily,
  requestLimitsOf,
  type EffortMappingOf,
  type GatewayFamilyConfig,
} from '@omne-harness/pi-ai-transport/family-kit'
import { bindMessages } from '@omne-harness/pi-ai-transport/messages'
import type { TiktokenExecutor, TiktokenResources } from '@omne-harness/tokenizer-tiktoken'
import { createAnthropicMeter } from './meter.ts'
import { ANTHROPIC_OWNER } from './owner.ts'
import { effortMapping } from './profiles.ts'
import type { AnthropicRecord } from './record.ts'
import { ANTHROPIC_RECORDS } from './records.ts'

export type AnthropicFamilyConfig = GatewayFamilyConfig &
  Readonly<{ tokenizer: TiktokenResources; executor: Pick<TiktokenExecutor, 'acquire'> }>

/** A family of the Messages engine and the Anthropic meter over the given records, published under the given owner. */
export function defineAnthropicFamily(
  owner: string,
  records: readonly AnthropicRecord[],
  config: AnthropicFamilyConfig,
  efforts: EffortMappingOf<AnthropicRecord>,
): PiFamily<PiChatBinding> {
  return defineGatewayFamily({
    owner,
    title: 'Anthropic',
    records,
    config,
    bind(record, { supplier, tokenizer, release, videoReader }) {
      const imageBytes = byteLimitOf(record, 'image-bytes')
      return bindMessages({
        record,
        bindingEfforts: efforts(record),
        supplier,
        meter: createAnthropicMeter(owner, record, tokenizer, config.margin),
        limits: config.limits,
        ...(imageBytes === undefined ? {} : { imageBytes }),
        ...requestLimitsOf(record),
        release,
        ...(videoReader === undefined ? {} : { videoReader }),
      })
    },
  })
}

export function createAnthropicFamily(config: AnthropicFamilyConfig): PiFamily<PiChatBinding> {
  return defineAnthropicFamily(ANTHROPIC_OWNER, ANTHROPIC_RECORDS, config, effortMapping)
}
