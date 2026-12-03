import { judgeContentBlock, type ContentReference } from '@omne-harness/content-block'
import { readJsonText } from '@omne-harness/json-text'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { FixedModelRequest } from '@omne-harness/model-contract'
import type { ToolRenderedResult } from '@omne-harness/tool-contract'
import {
  defaultResultPolicy,
  describedAdoption,
  judgeCommittedToolResult,
  type AuthorSegment,
  type OutputCodec,
  type ToolMessageContentBlock,
  type ToolPrimitiveFailure,
  type ToolReturnValidator,
} from '@omne-harness/tool-contract/provider'
import { z } from 'zod'
import { MODELS_SOURCE } from './identities.ts'
import type { ModelsCallSource } from './port.ts'
import { programValue } from './program.ts'
import { OWNER, type ArgumentsOf, type ModelsArguments } from './protocol.ts'
import { NOW, prepareRefusal, refused, unavailable, type Refusal } from './refusals.ts'

/** A generate result: the receipt the model reads, the products only the person sees, the value for a program. */
export type Generated = ToolRenderedResult<ToolMessageContentBlock>

export async function generationRequest(
  source: ModelsCallSource,
  params: ArgumentsOf<'generate'>['params'],
): Promise<Outcome<FixedModelRequest, Refusal>> {
  const generations = source.generations()
  if (generations === undefined)
    return fail(unavailable(`the generation models cannot be reached now. ${NOW}`))
  const prepared = await generations.prepare({
    principal: source.principal,
    tenant: source.tenant,
    model: params.model,
    parameters: params.parameters,
    source: MODELS_SOURCE,
  })
  if ('ok' in prepared) return succeed(prepared.ok)
  const { failure } = prepared
  return failure.kind === 'invalid' && failure.field === 'model'
    ? fail(
        refused(
          `${params.model} cannot generate for you: ${failure.reason}. Use search with kind generation to list the models you can use.`,
        ),
      )
    : fail(prepareRefusal(failure, params.model))
}

const field = z.string().min(1)
const contentSchema = z.strictObject({
  products: z
    .array(
      z.strictObject({
        kind: z.enum(['image', 'voice', 'file']),
        ref: z.strictObject({
          storage: field,
          key: field,
          mediaType: field,
          bytes: field,
          digest: field,
        }),
        facts: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .min(1),
  usage: z.array(z.unknown()).optional(),
  cost: z.array(z.unknown()).optional(),
})

const MODEL_SEES = { toHuman: true, toModel: true } as const
const PERSON_SEES = { toHuman: true, toModel: false } as const

/** A reference as one canonical JSON: the fields in the order a canvas media.object identity writes. */
const canonical = ({ storage, key, mediaType, bytes, digest }: ContentReference) => ({
  storage,
  key,
  mediaType,
  bytes,
  digest,
})

function block(value: object): ToolMessageContentBlock | undefined {
  const judged = judgeContentBlock(value)
  if ('rejected' in judged) return undefined
  const allowed = defaultResultPolicy.judge(judged.ok)
  return 'ok' in allowed ? allowed.ok : undefined
}

const unreadable = (): Outcome<never, ToolPrimitiveFailure> =>
  fail({ kind: 'invalid', reason: 'what the Model call of this call gave cannot be read' })

type Content = z.output<typeof contentSchema>

function shownOf(parsed: Content): ToolMessageContentBlock[] | undefined {
  const shown: ToolMessageContentBlock[] = []
  for (const [index, product] of parsed.products.entries()) {
    const made = block({
      kind: product.kind,
      id: `Models.generate.${String(index)}`,
      visibility: PERSON_SEES,
      ref: product.ref,
      transcript: null,
      ...(product.facts === undefined ? {} : { facts: product.facts }),
    })
    if (made === undefined) return undefined
    shown.push(made)
  }
  return shown
}

/** Why the products are not shown: the first one this call could not hold. */
async function notHeld(source: ModelsCallSource, parsed: Content): Promise<string | undefined> {
  for (const product of parsed.products) {
    const held = await source.media.hold({ ref: product.ref }).catch(() => undefined)
    if (held === undefined || 'failure' in held)
      return `the products were made but this call cannot keep them now: ${held?.failure.reason ?? 'media did not answer'}`
  }
  return undefined
}

const receiptValue = (model: string, parsed: Content, notShown: string | undefined) => ({
  model,
  products: parsed.products.map(({ kind, ref, facts }) => ({
    kind,
    ref: canonical(ref),
    ...(facts === undefined ? {} : { facts }),
  })),
  ...(parsed.usage === undefined ? {} : { usage: parsed.usage }),
  ...(parsed.cost === undefined ? {} : { cost: parsed.cost }),
  ...(notShown === undefined ? {} : { notShown }),
})

/** The result of a generate: each product held for this call and shown to the person, and a receipt.
 * A product this call cannot hold is not shown; the receipt still names it and says why. */
export async function generated(
  source: ModelsCallSource,
  model: string,
  content: string | null,
): Promise<Outcome<AuthorSegment<Uint8Array, Generated>, ToolPrimitiveFailure>> {
  let parsed: Content
  try {
    parsed = contentSchema.parse(JSON.parse(content ?? ''))
  } catch {
    return unreadable()
  }
  const shown = shownOf(parsed)
  if (shown === undefined) return unreadable()
  const notShown = await notHeld(source, parsed)
  const value = receiptValue(model, parsed, notShown)
  const receipt = block({
    kind: 'text',
    id: 'Models.generate.text',
    visibility: MODEL_SEES,
    text: `done Models generate ${model}\n${JSON.stringify(value)}`,
  })
  if (receipt === undefined) return unreadable()
  const data = source.byProgram
    ? programValue('generate', value)
    : succeed({ kind: 'none' } as const)
  if ('failure' in data) return fail({ kind: 'invalid', reason: data.failure.reason })
  return succeed({
    kind: 'completed',
    value: {
      content: notShown === undefined ? [receipt, ...shown] : [receipt],
      data: data.ok,
      original: { kind: 'none' },
      attachments: [],
    },
  })
}

const resultAdoption = describedAdoption({
  owner: OWNER,
  name: 'generate-result-json',
  revision: '1',
  changes:
    'A generate result as UTF-8 JSON: the receipt, the products the person sees, the program value.',
})
const encoder = new TextEncoder()

/** A result as the Tool result policy takes it, within the byte budget of a Models result. */
function checked(
  value: unknown,
  maximum: number,
): Outcome<Generated, Readonly<{ reason: string }>> {
  const judged = judgeCommittedToolResult(defaultResultPolicy, value)
  if ('failure' in judged) return judged
  if (judged.ok.original.kind !== 'none')
    return fail({ reason: 'a generate result has no original' })
  const result: Generated = { ...judged.ok, original: { kind: 'none' } }
  return encoder.encode(JSON.stringify(result)).byteLength <= maximum
    ? succeed(result)
    : fail({ reason: 'the Models result exceeds resultMaxBytes' })
}

export function generatedCodec(maximum: number): OutputCodec<Generated> {
  return {
    adoption: resultAdoption,
    encode(value) {
      const result = checked(value, maximum)
      return 'failure' in result ? result : succeed(encoder.encode(JSON.stringify(result.ok)))
    },
    decode(bytes) {
      const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes)
      const read = readJsonText(text, {
        maxBytes: maximum,
        maxDepth: 64,
        maxItems: maximum,
        maxMembers: maximum,
        maxStringLength: maximum,
        maxNumberLength: 64,
      })
      return read.kind === 'ok'
        ? checked(JSON.parse(text), maximum)
        : fail({ reason: 'invalid-generate-result-json' })
    },
  }
}

export function generatedOutput(maximum: number): ToolReturnValidator<ModelsArguments, Generated> {
  return { adoption: resultAdoption, check: ({ value }) => checked(value, maximum) }
}
