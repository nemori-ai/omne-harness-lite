import type { MediaMeasurementFact, TransportFailure } from '@omne-harness/model-contract'
import type { ModelTextTokenizer } from '@omne-harness/model-contract/provider'
import type { Outcome } from '@omne-harness/operation-result'
import type { FamilyMeter, MeterMargin } from '@omne-harness/pi-ai-transport/chat-completions'
import {
  chatRepresentation,
  chatUnitsOf,
  componentAdoption,
  createGatewayMeter,
  type ChatUnit,
} from '@omne-harness/pi-ai-transport/family-kit'
import { IMAGE_RULES, type ImageDetail } from './images.ts'
import type { OpenAiRecord } from './record.ts'

export const OUTPUT_GROUP_METHOD = 'openai-complete-output-group-workload-estimated/1'
export { ANCHORED_METHOD, type MeterMargin } from '@omne-harness/pi-ai-transport/chat-completions'

const DETAILS: readonly ImageDetail[] = ['low', 'high', 'auto', 'original']

function unavailable(owner: string, diagnostic: string): Outcome<never, TransportFailure> {
  return { failure: { kind: 'unavailable', dependency: owner, diagnostic } }
}

// A minute of speech takes about 600 tokens of the window (OpenAI audio understanding guide, read
// 2026-12-12); the bill counts twice that, which is the gateway's affair, not the window's.
const VOICE_TOKENS_PER_SECOND = 10

function voiceTokens(
  owner: string,
  units: readonly ChatUnit<ImageDetail>[],
  media: readonly MediaMeasurementFact[],
  extras: bigint[],
): Outcome<void, TransportFailure> {
  const facts = media.filter(fact => fact.kind === 'voice')
  const voices = units.flatMap((unit, index) => Array.from({ length: unit.voices }, () => index))
  if (facts.length !== voices.length) return unavailable(owner, 'voice-measurement-missing')
  for (const [position, fact] of facts.entries()) {
    const index = voices[position]
    if (fact.kind !== 'voice' || index === undefined)
      return unavailable(owner, 'voice-measurement-missing')
    const seconds = Math.ceil(Number(fact.durationMs) / 1000)
    extras[index] = (extras[index] ?? 0n) + BigInt(seconds * VOICE_TOKENS_PER_SECOND)
  }
  return { ok: undefined }
}

function imageTokens(
  owner: string,
  record: OpenAiRecord,
  units: readonly ChatUnit<ImageDetail>[],
  media: readonly MediaMeasurementFact[],
): Outcome<readonly bigint[], TransportFailure> {
  const facts = media.filter(fact => fact.kind === 'image')
  const images = units.flatMap((unit, index) => unit.images.map(image => ({ ...image, index })))
  if (facts.length !== images.length) return unavailable(owner, 'image-measurement-missing')
  const rule = IMAGE_RULES[record.meter.image]
  const extras = units.map(() => 0n)
  const spoken = voiceTokens(owner, units, media, extras)
  if (!('ok' in spoken)) return spoken
  for (const [position, fact] of facts.entries()) {
    const image = images[position]
    if (fact.kind !== 'image' || image === undefined)
      return unavailable(owner, 'image-measurement-missing')
    const tokens = rule({
      width: Number(fact.widthPixels),
      height: Number(fact.heightPixels),
      detail: image.detail,
    })
    if (tokens === null)
      return {
        failure: {
          kind: 'unsupported',
          field: `image ${position}`,
          adapter: componentAdoption(owner, record, 'media'),
        },
      }
    extras[image.index] = (extras[image.index] ?? 0n) + BigInt(tokens)
  }
  return { ok: extras }
}

// A chat record names the role of the system prompt and the image detail on its wire. The
// Responses interface sends the system prompt as a developer message and writes no image detail.
export function createOpenAiMeter(
  owner: string,
  record: OpenAiRecord,
  tokenizer: ModelTextTokenizer,
  margin: MeterMargin,
): FamilyMeter {
  const responses = 'engine' in record
  return createGatewayMeter({
    owner,
    record,
    tokenizer,
    margin,
    outputGroup: OUTPUT_GROUP_METHOD,
    uncountable: 'encrypted-reasoning-not-countable',
    form: 'as-written',
    contentOf: tokenInput => chatUnitsOf(tokenInput, DETAILS),
    imageTokens: ({ units, media }) => imageTokens(owner, record, units, media),
    represent: view =>
      chatRepresentation(view, {
        instructionRole: responses ? 'developer' : record.wire.roles.instruction,
        imageDetail: responses ? 'auto' : (record.wire.image?.detail ?? 'auto'),
        files: false,
        voices: responses && record.wire.voice !== undefined,
      }),
  })
}
