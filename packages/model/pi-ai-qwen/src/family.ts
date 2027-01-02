import type { PiChatBinding, PiFamily } from '@omne-harness/pi-ai-transport'
import { bindChatCompletions } from '@omne-harness/pi-ai-transport/chat-completions'
import {
  byteLimitOf,
  chatTextHooks,
  defineGatewayFamily,
  optionalImageBytes,
  type GatewayFamilyConfig,
  requestLimitsOf,
} from '@omne-harness/pi-ai-transport/family-kit'
import type { TiktokenExecutor, TiktokenResources } from '@omne-harness/tokenizer-tiktoken'
import { createQwenMeter } from './meter.ts'
import { QWEN_OWNER } from './owner.ts'
import { effortsOf } from './profiles.ts'
import { QWEN_RECORDS } from './records.ts'

export type QwenFamilyConfig = GatewayFamilyConfig &
  Readonly<{ tokenizer: TiktokenResources; executor: Pick<TiktokenExecutor, 'acquire'> }>

export function createQwenFamily(config: QwenFamilyConfig): PiFamily<PiChatBinding> {
  return defineGatewayFamily({
    owner: QWEN_OWNER,
    title: 'Qwen',
    records: QWEN_RECORDS,
    config,
    bind(record, { supplier, tokenizer, release, reader }) {
      const voiceBytes = byteLimitOf(record, 'voice-bytes')
      if ((voiceBytes !== undefined) !== record.profile.input.includes('voice'))
        throw new RangeError(`record ${record.name} has inconsistent voice support`)
      return bindChatCompletions({
        record,
        bindingEfforts: effortsOf(record),
        supplier,
        hooks: chatTextHooks(QWEN_OWNER, record),
        meter: createQwenMeter(record, tokenizer, config.margin),
        limits: config.limits,
        ...(voiceBytes === undefined ? {} : { voiceBytes }),
        ...optionalImageBytes(record),
        ...requestLimitsOf(record),
        release,
        ...(reader === undefined ? {} : { reader }),
      })
    },
  })
}
