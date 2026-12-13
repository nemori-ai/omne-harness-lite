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
import { createMiniMaxMeter } from './meter.ts'
import { MINIMAX_OWNER } from './owner.ts'
import { effortMapping } from './profiles.ts'
import { MINIMAX_RECORDS } from './records.ts'

export type MiniMaxFamilyConfig = GatewayFamilyConfig &
  Readonly<{ tokenizer: TiktokenResources; executor: Pick<TiktokenExecutor, 'acquire'> }>

export function createMiniMaxFamily(config: MiniMaxFamilyConfig): PiFamily<PiChatBinding> {
  return defineGatewayFamily({
    owner: MINIMAX_OWNER,
    title: 'MiniMax',
    records: MINIMAX_RECORDS,
    config,
    bind(record, { supplier, tokenizer, release, videoReader }) {
      const imageBytes = byteLimitOf(record, 'image-bytes')
      if (imageBytes === undefined)
        throw new RangeError(`record ${record.name} has no image-bytes limit`)
      return bindChatCompletions({
        record,
        bindingEfforts: effortMapping(),
        supplier,
        hooks: chatTextHooks(MINIMAX_OWNER, record),
        meter: createMiniMaxMeter(record, tokenizer, config.margin),
        limits: config.limits,
        imageBytes,
        ...requestLimitsOf(record),
        release,
        ...(videoReader === undefined ? {} : { videoReader }),
      })
    },
  })
}
