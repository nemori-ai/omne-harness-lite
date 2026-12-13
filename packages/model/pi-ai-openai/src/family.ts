import type { PiChatBinding, PiFamily } from '@omne-harness/pi-ai-transport'
import { bindChatCompletions } from '@omne-harness/pi-ai-transport/chat-completions'
import {
  byteLimitOf,
  defineGatewayFamily,
  type EffortMappingOf,
  type GatewayFamilyConfig,
  requestLimitsOf,
} from '@omne-harness/pi-ai-transport/family-kit'
import { bindResponses } from '@omne-harness/pi-ai-transport/responses'
import type { TiktokenExecutor, TiktokenResources } from '@omne-harness/tokenizer-tiktoken'
import { createOpenAiMeter } from './meter.ts'
import { OPENAI_OWNER } from './owner.ts'
import { effortMapping } from './profiles.ts'
import type { OpenAiRecord } from './record.ts'
import { OPENAI_RECORDS } from './records.ts'
import { hooksOf } from './rules.ts'

/** A record that takes speech: its wire, its profile and its two limits of a recording agree on it. */
function voiceBytesOf(record: OpenAiRecord): number | undefined {
  const wire = 'engine' in record ? record.wire.voice !== undefined : false
  const limits = ['voice-bytes', 'voice-duration-ms'].map(metric => byteLimitOf(record, metric))
  if (
    wire !== record.profile.input.includes('voice') ||
    limits.some(limit => (limit !== undefined) !== wire)
  )
    throw new RangeError(`record ${record.name} has inconsistent voice support`)
  return limits[0]
}

export type OpenAiFamilyConfig = GatewayFamilyConfig &
  Readonly<{
    tokenizer: TiktokenResources
    executor: Pick<TiktokenExecutor, 'acquire'>
  }>

/** A family of the OpenAI engines and rules over the given records, published under the given owner. */
export function defineOpenAiFamily(
  owner: string,
  records: readonly OpenAiRecord[],
  config: OpenAiFamilyConfig,
  efforts: EffortMappingOf<OpenAiRecord>,
): PiFamily<PiChatBinding> {
  return defineGatewayFamily({
    owner,
    title: 'OpenAI',
    records,
    config,
    bind(record, { supplier, tokenizer, release, videoReader }) {
      const imageBytes = byteLimitOf(record, 'image-bytes')
      const voiceBytes = voiceBytesOf(record)
      const input = {
        bindingEfforts: efforts(record),
        supplier,
        meter: createOpenAiMeter(owner, record, tokenizer, config.margin),
        limits: config.limits,
        ...(imageBytes === undefined ? {} : { imageBytes }),
        ...(voiceBytes === undefined ? {} : { voiceBytes }),
        ...requestLimitsOf(record),
        ...(videoReader === undefined ? {} : { videoReader }),
        release,
      }
      return 'engine' in record
        ? bindResponses({ record, ...input })
        : bindChatCompletions({ record, ...input, hooks: hooksOf(owner, record) })
    },
  })
}

export function createOpenAiFamily(config: OpenAiFamilyConfig): PiFamily<PiChatBinding> {
  return defineOpenAiFamily(OPENAI_OWNER, OPENAI_RECORDS, config, effortMapping)
}
