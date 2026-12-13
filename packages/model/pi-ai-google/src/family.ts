import type { PiChatBinding, PiFamily } from '@omne-harness/pi-ai-transport'
import { bindChatCompletions } from '@omne-harness/pi-ai-transport/chat-completions'
import {
  byteLimitOf,
  defineGatewayFamily,
  type GatewayFamilyConfig,
  requestLimitsOf,
} from '@omne-harness/pi-ai-transport/family-kit'
import type { TiktokenExecutor, TiktokenResources } from '@omne-harness/tokenizer-tiktoken'
import { createGoogleMeter } from './meter.ts'
import { GOOGLE_OWNER } from './owner.ts'
import { effortMapping } from './profiles.ts'
import { GOOGLE_RECORDS } from './records.ts'
import { googleHooks } from './rules.ts'

export type GoogleFamilyConfig = GatewayFamilyConfig &
  Readonly<{ tokenizer: TiktokenResources; executor: Pick<TiktokenExecutor, 'acquire'> }>

export function createGoogleFamily(config: GoogleFamilyConfig): PiFamily<PiChatBinding> {
  return defineGatewayFamily({
    owner: GOOGLE_OWNER,
    title: 'Google',
    records: GOOGLE_RECORDS,
    config,
    bind(record, { supplier, tokenizer, release, videoReader }) {
      const imageBytes = byteLimitOf(record, 'image-bytes')
      if (imageBytes === undefined)
        throw new RangeError(`record ${record.name} has no image-bytes limit`)
      return bindChatCompletions({
        record,
        bindingEfforts: effortMapping(record),
        supplier,
        hooks: googleHooks(record),
        meter: createGoogleMeter(record, tokenizer, config.margin),
        limits: config.limits,
        imageBytes,
        ...requestLimitsOf(record),
        release,
        ...(videoReader === undefined ? {} : { videoReader }),
      })
    },
  })
}
