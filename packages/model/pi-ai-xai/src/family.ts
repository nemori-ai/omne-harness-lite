import type { PiChatBinding, PiFamily } from '@omne-harness/pi-ai-transport'
import { bindChatCompletions } from '@omne-harness/pi-ai-transport/chat-completions'
import {
  byteLimitOf,
  defineGatewayFamily,
  type GatewayFamilyConfig,
  requestLimitsOf,
} from '@omne-harness/pi-ai-transport/family-kit'
import type { TiktokenExecutor, TiktokenResources } from '@omne-harness/tokenizer-tiktoken'
import { createXaiMeter } from './meter.ts'
import { XAI_OWNER } from './owner.ts'
import { effortMapping } from './profiles.ts'
import { XAI_RECORDS } from './records.ts'
import { xaiHooks } from './rules.ts'

export type XaiFamilyConfig = GatewayFamilyConfig &
  Readonly<{ tokenizer: TiktokenResources; executor: Pick<TiktokenExecutor, 'acquire'> }>

export function createXaiFamily(config: XaiFamilyConfig): PiFamily<PiChatBinding> {
  return defineGatewayFamily({
    owner: XAI_OWNER,
    title: 'xAI',
    records: XAI_RECORDS,
    config,
    bind(record, { supplier, tokenizer, release, videoReader }) {
      const imageBytes = byteLimitOf(record, 'image-bytes')
      if (imageBytes === undefined)
        throw new RangeError(`record ${record.name} has no image-bytes limit`)
      return bindChatCompletions({
        record,
        bindingEfforts: effortMapping(),
        supplier,
        hooks: xaiHooks(record),
        meter: createXaiMeter(record, tokenizer, config.margin),
        limits: config.limits,
        imageBytes,
        ...requestLimitsOf(record),
        release,
        ...(videoReader === undefined ? {} : { videoReader }),
      })
    },
  })
}
