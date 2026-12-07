import type { ModelTextTokenizer } from '@omne-harness/model-contract/provider'
import type { FamilyMeter, MeterMargin } from '@omne-harness/pi-ai-transport/chat-completions'
import {
  chatRepresentation,
  chatUnitsOf,
  createGatewayMeter,
  tileImageTokens,
} from '@omne-harness/pi-ai-transport/family-kit'
import { XAI_OWNER } from './owner.ts'
import type { XaiRecord } from './record.ts'

const OUTPUT_GROUP_METHOD = 'xai-complete-output-group-workload-estimated/1'

export function createXaiMeter(
  record: XaiRecord,
  tokenizer: ModelTextTokenizer,
  margin: MeterMargin,
): FamilyMeter {
  return createGatewayMeter({
    owner: XAI_OWNER,
    record,
    tokenizer,
    margin,
    outputGroup: OUTPUT_GROUP_METHOD,
    uncountable: 'reasoning-not-countable',
    form: 'as-written',
    contentOf: tokenInput => chatUnitsOf(tokenInput, ['auto']),
    imageTokens: ({ units, media }) => tileImageTokens(XAI_OWNER, record.meter.image, units, media),
    represent: view =>
      chatRepresentation(view, {
        instructionRole: record.wire.roles.instruction,
        imageDetail: record.wire.image?.detail ?? 'auto',
        files: false,
      }),
  })
}
