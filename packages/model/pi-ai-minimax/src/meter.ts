import type { ModelTextTokenizer } from '@omne-harness/model-contract/provider'
import type { FamilyMeter, MeterMargin } from '@omne-harness/pi-ai-transport/chat-completions'
import {
  chatRepresentation,
  chatUnitsOf,
  createGatewayMeter,
  tileImageTokens,
} from '@omne-harness/pi-ai-transport/family-kit'
import { MINIMAX_OWNER } from './owner.ts'
import type { MiniMaxRecord } from './record.ts'

const OUTPUT_GROUP_METHOD = 'minimax-complete-output-group-workload-estimated/1'

// The endpoint charged one token per 28×28 tile plus 2 and scaled a small square image to 6×6
// tiles; the framing charge carries that floor. An oblong image under 168 px stays underestimated.
const IMAGE_TILES = { tilePixels: '28', tokensPerTile: '1', overheadTokens: '37' } as const

export function createMiniMaxMeter(
  record: MiniMaxRecord,
  tokenizer: ModelTextTokenizer,
  margin: MeterMargin,
): FamilyMeter {
  return createGatewayMeter({
    owner: MINIMAX_OWNER,
    record,
    tokenizer,
    margin,
    outputGroup: OUTPUT_GROUP_METHOD,
    uncountable: 'reasoning-not-countable',
    form: 'as-written',
    contentOf: tokenInput => chatUnitsOf(tokenInput, ['auto']),
    imageTokens: ({ units, media }) => tileImageTokens(MINIMAX_OWNER, IMAGE_TILES, units, media),
    represent: view =>
      chatRepresentation(view, {
        instructionRole: record.wire.roles.instruction,
        imageDetail: record.wire.image?.detail ?? 'auto',
        files: false,
      }),
  })
}
