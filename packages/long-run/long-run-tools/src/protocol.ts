import { readJsonText, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { askIdSchema, itemIdSchema } from '@omne-harness/long-run-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ParameterContract } from '@omne-harness/tool-contract'
import {
  argumentProblems,
  createDefaultParameterCodec,
  describedAdoption,
  type ParameterCodec,
} from '@omne-harness/tool-contract/provider'
import { z } from 'zod'

const OWNER = '@omne-harness/long-run-tools'
export const longRunAdoption = describedAdoption({
  owner: OWNER,
  name: 'long-run-protocol',
  revision: '1',
  changes:
    'One declaration with the command named in the call; the conversation comes from the call.',
})
const vocabulary = describedAdoption({
  owner: OWNER,
  name: 'json-schema',
  revision: '2020-12',
  dialect: 'https://json-schema.org/draft/2020-12/schema',
})
const limits = {
  maxBytes: 262_144,
  maxDepth: 16,
  maxItems: 512,
  maxMembers: 64,
  maxStringLength: 16_384,
  maxNumberLength: 32,
}

export function tree(value: unknown): JsonValue {
  const read = readJsonText(JSON.stringify(value), limits)
  if (read.kind !== 'ok') throw new TypeError('LongRun protocol JSON is not bounded')
  return read.value
}

/** Every command of the tool. None of them closes a book. */
export const longRunCommandNames = ['help', 'show', 'open', 'record', 'done', 'wait'] as const
export type LongRunCommandName = (typeof longRunCommandNames)[number]

/** What one card, one line of a block and one receipt still show whole. */
const says = z.string().trim().min(1).max(2_000)
const asks = z.array(z.strictObject({ says })).min(1).max(50)
const askIds = z.array(askIdSchema).min(1).max(50)
const instant = z.iso.datetime({ offset: true })

const waitsFor = z.union([
  z.strictObject({
    person: z.strictObject({
      question: z.string().trim().min(1).max(256),
      options: z.array(z.string().trim().min(1).max(256)).min(1).max(6),
      ifNoAnswer: says,
    }),
  }),
  z.strictObject({ until: instant }),
  z.strictObject({ event: says }),
  z.null(),
])

const shapes = {
  help: z.strictObject({ name: z.enum(longRunCommandNames).optional() }),
  show: z.strictObject({ asks: askIds.optional() }),
  open: z.strictObject({ why: z.string().trim().min(1).max(500), asks }),
  record: z.strictObject({
    words: z.union([z.literal('new'), z.array(itemIdSchema).max(200)]),
    asks: asks.optional(),
    changes: z
      .array(z.strictObject({ ask: askIdSchema, says, looser: z.literal(true).optional() }))
      .min(1)
      .optional(),
    drops: askIds.optional(),
    reopens: z
      .array(z.strictObject({ ask: askIdSchema, why: says }))
      .min(1)
      .optional(),
    answers: askIds.optional(),
    mended: says.optional(),
    aside: says.optional(),
    next: z
      .array(z.strictObject({ ask: askIdSchema, says }))
      .min(1)
      .optional(),
  }),
  done: z.strictObject({
    asks: z
      .array(
        z.strictObject({
          ask: askIdSchema,
          saw: says,
          again: says.nullable(),
          calls: z.array(z.string().min(1).max(256)).max(20),
        }),
      )
      .min(1)
      .max(50),
  }),
  wait: z.strictObject({ ask: askIdSchema, for: waitsFor }),
} as const satisfies Record<LongRunCommandName, z.ZodType>

export type LongRunArguments = {
  [K in LongRunCommandName]: Readonly<{ command: K; params: z.output<(typeof shapes)[K]> }>
}[LongRunCommandName]
export type ArgumentsOf<K extends LongRunCommandName> = Extract<LongRunArguments, { command: K }>

export function longRunContract(name: LongRunCommandName): ParameterContract {
  const { $schema: _dialect, ...schema } = z.toJSONSchema(shapes[name]) as Record<string, unknown>
  return { schema: tree(schema), vocabulary, descriptions: [] }
}

const strictJson = createDefaultParameterCodec(limits)

/** Parses the params of one command. A field the command does not have is invalid: it is never dropped silently. */
export function longRunParameterCodec(name: LongRunCommandName): ParameterCodec<LongRunArguments> {
  if ('failure' in strictJson) throw new TypeError(strictJson.failure.reason)
  const base = strictJson.ok
  return {
    adoption: longRunAdoption,
    parse(input) {
      const read = base.parse(input)
      if ('failure' in read) return read
      const value: unknown = JSON.parse(writeJsonText(read.ok))
      const parsed = shapes[name].safeParse(value)
      if (parsed.success) return succeed({ command: name, params: parsed.data } as LongRunArguments)
      const problems = argumentProblems(parsed.error.issues, value)
      return fail({ kind: 'invalid', reason: 'arguments', problems })
    },
  }
}
