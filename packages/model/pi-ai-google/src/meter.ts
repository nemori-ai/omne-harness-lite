import type { ModelTextTokenizer } from '@omne-harness/model-contract/provider'
import type { FamilyMeter, MeterMargin } from '@omne-harness/pi-ai-transport/chat-completions'
import {
  chatRepresentation,
  chatUnitsOf,
  createGatewayMeter,
  tileImageTokens,
} from '@omne-harness/pi-ai-transport/family-kit'
import { GOOGLE_OWNER } from './owner.ts'
import type { GoogleRecord } from './record.ts'

const OUTPUT_GROUP_METHOD = 'google-complete-output-group-workload-estimated/1'

export function createGoogleMeter(
  record: GoogleRecord,
  tokenizer: ModelTextTokenizer,
  margin: MeterMargin,
): FamilyMeter {
  return createGatewayMeter({
    owner: GOOGLE_OWNER,
    record,
    tokenizer,
    margin,
    outputGroup: OUTPUT_GROUP_METHOD,
    uncountable: 'reasoning-not-countable',
    form: 'as-written',
    contentOf: tokenInput => chatUnitsOf(tokenInput, ['auto']),
    imageTokens: ({ units, media }) =>
      tileImageTokens(GOOGLE_OWNER, record.meter.image, units, media),
    represent: view =>
      chatRepresentation(view, {
        instructionRole: record.wire.roles.instruction,
        imageDetail: record.wire.image?.detail ?? 'auto',
        files: false,
      }),
  })
}
