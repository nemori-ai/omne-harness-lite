import { createHash } from 'node:crypto'
import { readJsonText } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import { defineSchema, jsonSchemaDefinition } from '@omne-harness/schema-provider'
import type { ToolProgramAccess, ToolReturnDeclaration } from '@omne-harness/tool-contract'
import {
  describedAdoption,
  type OutputCodec,
  type TextRenderer,
  type ToolProgramOutput,
  type ToolReturnValidator,
} from '@omne-harness/tool-contract/provider'
import {
  OWNER,
  modelsAdoption,
  tree,
  type ModelsArguments,
  type ModelsCommandName,
} from './protocol.ts'

/** What a command answers: the text a reader gets and, in a program call, the value the text shows. */
export type Said = Readonly<{ text: string; data?: unknown }>

/** The most one value handed to a program may take as JSON text. */
const DATA_MAX_BYTES = 8 * 1024 * 1024
const LIMITS = {
  maxBytes: DATA_MAX_BYTES,
  maxDepth: 16,
  maxItems: 4096,
  maxMembers: 64,
  maxStringLength: DATA_MAX_BYTES,
  maxNumberLength: 32,
}
const DOCUMENT = { type: 'object' } as const
const ANSWER_DOCUMENT = {
  type: 'object',
  required: ['text'],
  properties: { text: { type: 'string' } },
} as const

/** A program finds and reads models and calls them; the provider overview is for a reader. */
const isOpen = (name: ModelsCommandName) =>
  name === 'search' || name === 'inspect' || name === 'chat' || name === 'decide'
export const programAccessOf = (name: ModelsCommandName): ToolProgramAccess =>
  isOpen(name) ? { kind: 'open', unless: [] } : { kind: 'closed' }

const sha256 = (text: string): string => `sha256:${createHash('sha256').update(text).digest('hex')}`
const identityOf = (id: string, document: object) => ({
  id,
  revision: '1',
  digest: sha256(JSON.stringify(document)),
})
const dataContract = describedAdoption({
  owner: OWNER,
  name: 'program-data-json',
  revision: '1',
  changes: 'The value a Models command gives a program: the JSON its text shows.',
})
const answerCodec = describedAdoption({
  owner: OWNER,
  name: 'answer-json',
  revision: '1',
  changes: 'An answer as UTF-8 JSON: the text for a reader and the value for a program.',
})

export function answerReturns(
  name: ModelsCommandName,
  body: Extract<ToolReturnDeclaration, { kind: 'ordinary' }>['body'],
): Extract<ToolReturnDeclaration, { kind: 'ordinary' }> {
  const id = `${OWNER}/program/${name}`
  return {
    kind: 'ordinary',
    value: {
      kind: 'encoded-value',
      codec: answerCodec,
      value: {
        identity: identityOf(`${id}/answer`, ANSWER_DOCUMENT),
        definition: { schema: tree(ANSWER_DOCUMENT), vocabulary: modelsAdoption, descriptions: [] },
      },
    },
    program: !isOpen(name)
      ? { kind: 'none' }
      : {
          kind: 'json',
          contract: dataContract,
          schema: identityOf(id, DOCUMENT),
          definition: { schema: tree(DOCUMENT), vocabulary: modelsAdoption, descriptions: [] },
          maxBytes: DATA_MAX_BYTES,
          external: false,
        },
    body,
    offloading: { inline: { kind: 'system' }, retention: { kind: 'system' } },
  }
}

const isSaid = (value: unknown): value is Said =>
  typeof value === 'object' && value !== null && typeof Reflect.get(value, 'text') === 'string'
const encoder = new TextEncoder()

export type AnswerParts = Readonly<{
  codec: OutputCodec<Said>
  output: ToolReturnValidator<ModelsArguments, Said>
  renderer: TextRenderer<Said>
  program: ToolProgramOutput<Said>
}>

/** The codec, the check, the text and the program value of a command. */
export function answerParts(name: ModelsCommandName, maximum: number): AnswerParts {
  const id = `${OWNER}/program/${name}`
  return {
    codec: {
      adoption: answerCodec,
      encode: (value: unknown) =>
        isSaid(value)
          ? succeed(encoder.encode(JSON.stringify(value)))
          : fail({ reason: 'answer-required' }),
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
        isSaid(value) && encoder.encode(value.text).byteLength <= maximum
          ? succeed(value)
          : fail({ reason: 'the Models result exceeds resultMaxBytes' }),
    },
    renderer: { render: (value: Said) => succeed(value.text) },
    program: !isOpen(name)
      ? { kind: 'none' }
      : {
          kind: 'json',
          adoption: dataContract,
          schema: {
            identity: identityOf(id, DOCUMENT),
            maxBytes: DATA_MAX_BYTES,
            ref: defineSchema<unknown>({
              id,
              load: async () =>
                jsonSchemaDefinition<unknown>({ document: DOCUMENT, numbers: 'exact-or-reject' }),
            }),
          },
          encode(value) {
            if (value.data === undefined) return succeed(null)
            const read = readJsonText(JSON.stringify(value.data), LIMITS)
            return read.kind === 'ok'
              ? succeed(read.value)
              : fail({ reason: 'data-not-bounded-json' })
          },
        },
  }
}

/** The text is the head line and the JSON of the value; only a program call keeps the value. */
export function said(head: string, data: unknown, byProgram: boolean): Said {
  const text = `${head}\n${JSON.stringify(data)}`
  return byProgram ? { text, data } : { text }
}
