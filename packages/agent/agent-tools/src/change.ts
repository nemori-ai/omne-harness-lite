import { createHash } from 'node:crypto'
import { readJsonText } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import { defineSchema, jsonSchemaDefinition } from '@omne-harness/schema-provider'
import type { ToolReturnDeclaration } from '@omne-harness/tool-contract'
import {
  describedAdoption,
  type OutputCodec,
  type TextRenderer,
  type ToolProgramOutput,
  type ToolReturnValidator,
} from '@omne-harness/tool-contract/provider'
import type { LoopsFailure } from './port.ts'
import { loopsAdoption, tree, type LoopsArguments } from './protocol.ts'

/** What use or clear did: one of its own answers or the kind of its failure, the loop it named (null for clear), and on a failure its detail. */
export type LoopsChange = Readonly<{
  outcome: 'selected' | 'unchanged' | 'cleared' | LoopsFailure['kind']
  loop: string | null
  detail?: string | null
}>

/** The answer of use and clear: the line a reader gets and the data a loop reads. */
export type LoopsSaid = Readonly<{ text: string; data: LoopsChange }>

export function failedChange(failure: LoopsFailure, loop: string | null): LoopsChange {
  const detail =
    failure.kind === 'refused'
      ? failure.reason
      : failure.kind === 'unfit'
        ? failure.missing
        : failure.kind === 'unavailable'
          ? failure.diagnostic
          : null
  return { outcome: failure.kind, loop, detail }
}

const OWNER = '@omne-harness/agent-tools'
const DATA_MAX_BYTES = 8192
const LIMITS = {
  maxBytes: DATA_MAX_BYTES,
  maxDepth: 4,
  maxItems: 8,
  maxMembers: 8,
  maxStringLength: 4096,
  maxNumberLength: 32,
}
const nullableText = { type: ['string', 'null'] } as const
const DOCUMENT = {
  type: 'object',
  required: ['outcome', 'loop'],
  properties: {
    outcome: {
      enum: [
        'selected',
        'unchanged',
        'cleared',
        'refused',
        'unfit',
        'not-permitted',
        'unavailable',
        'unknown',
      ],
    },
    loop: nullableText,
    detail: nullableText,
  },
  additionalProperties: false,
} as const
const ANSWER = { type: 'object', required: ['text'], properties: { text: { type: 'string' } } }

const identityOf = (id: string, document: object) => ({
  id,
  revision: '1',
  digest: `sha256:${createHash('sha256').update(JSON.stringify(document)).digest('hex')}`,
})
const ID = `${OWNER}/program/change`
const dataContract = describedAdoption({
  owner: OWNER,
  name: 'change-data-json',
  revision: '1',
  changes: 'What use and clear did, as a loop reads it: outcome, loop and detail.',
})
const answerCodec = describedAdoption({
  owner: OWNER,
  name: 'change-answer-json',
  revision: '1',
  changes: 'An answer of use or clear as UTF-8 JSON: the text for a reader and the data.',
})

export function changeReturns(
  body: Extract<ToolReturnDeclaration, { kind: 'ordinary' }>['body'],
): Extract<ToolReturnDeclaration, { kind: 'ordinary' }> {
  return {
    kind: 'ordinary',
    value: {
      kind: 'encoded-value',
      codec: answerCodec,
      value: {
        identity: identityOf(`${ID}/answer`, ANSWER),
        definition: { schema: tree(ANSWER), vocabulary: loopsAdoption, descriptions: [] },
      },
    },
    program: {
      kind: 'json',
      contract: dataContract,
      schema: identityOf(ID, DOCUMENT),
      definition: { schema: tree(DOCUMENT), vocabulary: loopsAdoption, descriptions: [] },
      maxBytes: DATA_MAX_BYTES,
      external: false,
    },
    body,
    offloading: { inline: { kind: 'system' }, retention: { kind: 'system' } },
  }
}

const isSaid = (value: unknown): value is LoopsSaid =>
  typeof value === 'object' &&
  value !== null &&
  typeof Reflect.get(value, 'text') === 'string' &&
  typeof Reflect.get(value, 'data') === 'object'
const utf8 = (text: string) => new TextEncoder().encode(text)

/** The codec, the check, the text and the data of use and clear. */
export function changeParts(maximum: number): Readonly<{
  codec: OutputCodec<LoopsSaid>
  output: ToolReturnValidator<LoopsArguments, LoopsSaid>
  renderer: TextRenderer<LoopsSaid>
  program: ToolProgramOutput<LoopsSaid>
}> {
  return {
    codec: {
      adoption: answerCodec,
      encode: (value: unknown) =>
        isSaid(value) ? succeed(utf8(JSON.stringify(value))) : fail({ reason: 'answer-required' }),
      decode(bytes) {
        try {
          const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
          return isSaid(value) ? succeed(value) : fail({ reason: 'answer-required' })
        } catch {
          return fail({ reason: 'invalid-answer' })
        }
      },
    },
    output: {
      adoption: answerCodec,
      check: ({ value }: { value: unknown }) =>
        isSaid(value) && utf8(value.text).byteLength <= maximum
          ? succeed(value)
          : fail({ reason: 'bounded-text-required' }),
    },
    renderer: { render: (value: LoopsSaid) => succeed(value.text) },
    program: {
      kind: 'json',
      adoption: dataContract,
      schema: {
        identity: identityOf(ID, DOCUMENT),
        maxBytes: DATA_MAX_BYTES,
        ref: defineSchema<unknown>({
          id: ID,
          load: async () =>
            jsonSchemaDefinition<unknown>({ document: DOCUMENT, numbers: 'exact-or-reject' }),
        }),
      },
      encode(value) {
        const read = readJsonText(JSON.stringify(value.data), LIMITS)
        return read.kind === 'ok' ? succeed(read.value) : fail({ reason: 'data-not-bounded-json' })
      },
    },
  }
}
