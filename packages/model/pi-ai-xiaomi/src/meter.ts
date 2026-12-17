import type { MediaMeasurementFact, TransportFailure } from '@omne-harness/model-contract'
import type { ModelTextTokenizer } from '@omne-harness/model-contract/provider'
import type { Outcome } from '@omne-harness/operation-result'
import type { FamilyMeter, MeterMargin } from '@omne-harness/pi-ai-transport/chat-completions'
import {
  type ChatUnit,
  chatRepresentation,
  chatUnitsOf,
  componentAdoption,
  createGatewayMeter,
} from '@omne-harness/pi-ai-transport/family-kit'
import { IMAGE_MEDIA_TYPES, IMAGE_RULES } from './images.ts'
import { XIAOMI_OWNER } from './owner.ts'
import type { XiaomiRecord } from './record.ts'

const OUTPUT_GROUP_METHOD = 'xiaomi-complete-output-group-workload-estimated/1'

function isImageMediaType(mediaType: string): boolean {
  return IMAGE_MEDIA_TYPES.some(item => item === mediaType)
}

function imageTokens(
  owner: string,
  record: XiaomiRecord,
  units: readonly ChatUnit[],
  media: readonly MediaMeasurementFact[],
): Outcome<readonly bigint[], TransportFailure> {
  if (units.some(unit => unit.files))
    return {
      failure: { kind: 'unavailable', dependency: owner, diagnostic: 'file-text-not-countable' },
    }
  const facts = media.filter(fact => fact.kind === 'image')
  const holders = units.flatMap((unit, index) =>
    Array.from({ length: unit.images.length }, () => index),
  )
  if (facts.length !== holders.length)
    return {
      failure: { kind: 'unavailable', dependency: owner, diagnostic: 'image-measurement-missing' },
    }
  const rule = IMAGE_RULES[record.meter.image]
  const extras = units.map(() => 0n)
  for (const [position, fact] of facts.entries()) {
    const holder = holders[position]
    const tokens =
      holder !== undefined && fact.kind === 'image' && isImageMediaType(fact.mediaType)
        ? rule({ width: Number(fact.widthPixels), height: Number(fact.heightPixels) })
        : null
    if (tokens === null || holder === undefined)
      return {
        failure: {
          kind: 'unsupported',
          field: `image ${position}`,
          adapter: componentAdoption(owner, record, 'media'),
        },
      }
    extras[holder] = (extras[holder] ?? 0n) + BigInt(tokens)
  }
  return { ok: extras }
}

export function createXiaomiMeter(
  record: XiaomiRecord,
  tokenizer: ModelTextTokenizer,
  margin: MeterMargin,
): FamilyMeter {
  return createGatewayMeter({
    owner: XIAOMI_OWNER,
    record,
    tokenizer,
    margin,
    outputGroup: OUTPUT_GROUP_METHOD,
    uncountable: 'reasoning-not-countable',
    form: 'as-written',
    contentOf: tokenInput => chatUnitsOf(tokenInput, ['auto']),
    imageTokens: ({ units, media }) => imageTokens(XIAOMI_OWNER, record, units, media),
    represent: view =>
      chatRepresentation(view, {
        instructionRole: record.wire.roles.instruction,
        imageDetail: record.wire.image?.detail ?? 'auto',
        files: false,
      }),
  })
}
