import type { PiChatBinding, PiFamily } from '@omne-harness/pi-ai-transport'
import { bindChatCompletions } from '@omne-harness/pi-ai-transport/chat-completions'
import {
  byteLimitOf,
  chatTextHooks,
  defineGatewayFamily,
  type GatewayFamilyConfig,
  requestLimitsOf,
} from '@omne-harness/pi-ai-transport/family-kit'
import type { TiktokenExecutor, TiktokenResources } from '@omne-harness/tokenizer-tiktoken'
import { createXiaomiMeter } from './meter.ts'
import { XIAOMI_OWNER } from './owner.ts'
import { effortMapping } from './profiles.ts'
import { XIAOMI_RECORDS } from './records.ts'

export type XiaomiFamilyConfig = GatewayFamilyConfig &
  Readonly<{ tokenizer: TiktokenResources; executor: Pick<TiktokenExecutor, 'acquire'> }>

export function createXiaomiFamily(config: XiaomiFamilyConfig): PiFamily<PiChatBinding> {
  return defineGatewayFamily({
    owner: XIAOMI_OWNER,
    title: 'Xiaomi',
    records: XIAOMI_RECORDS,
    config,
    bind(record, { supplier, tokenizer, release, reader }) {
      const imageBytes = byteLimitOf(record, 'image-bytes')
      if (imageBytes === undefined)
        throw new RangeError(`record ${record.name} has no image-bytes limit`)
      return bindChatCompletions({
        record,
        bindingEfforts: effortMapping(),
        supplier,
        hooks: chatTextHooks(XIAOMI_OWNER, record),
        meter: createXiaomiMeter(record, tokenizer, config.margin),
        limits: config.limits,
        imageBytes,
        ...requestLimitsOf(record),
        release,
        ...(reader === undefined ? {} : { reader }),
      })
    },
  })
}
