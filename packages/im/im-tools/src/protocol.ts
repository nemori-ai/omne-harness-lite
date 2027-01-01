import { readJsonText, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ParameterContract } from '@omne-harness/tool-contract'
import {
  argumentProblems,
  createDefaultParameterCodec,
  describedAdoption,
  type ParameterCodec,
} from '@omne-harness/tool-contract/provider'
import { z } from 'zod'

export const OWNER = '@omne-harness/im-tools'
export const imAdoption = describedAdoption({
  owner: OWNER,
  name: 'im-protocol',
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
  maxBytes: 65_536,
  maxDepth: 12,
  maxItems: 256,
  maxMembers: 64,
  maxStringLength: 16_384,
  maxNumberLength: 32,
}
export function tree(value: unknown): JsonValue {
  const read = readJsonText(JSON.stringify(value), limits)
  if (read.kind !== 'ok') throw new TypeError('IM protocol JSON is not bounded')
  return read.value
}

export const imCommandNames = [
  'help',
  'people',
  'send',
  'follow',
  'reply',
  'propose',
  'look',
  'ask',
  'give',
  'read',
  'done',
] as const
export type ImCommandName = (typeof imCommandNames)[number]

const id = z.string().trim().min(1).max(500)
const name = z.string().trim().min(1).max(100)
/** Longer than any platform takes: which length one takes is said by its provider. */
const text = z.string().trim().min(1).max(12_000)
const shapes = {
  help: z.strictObject({ name: z.enum(imCommandNames).optional() }),
  people: z.union([z.strictObject({ name }), z.strictObject({ group: id })]),
  send: z.strictObject({
    to: z.union([z.strictObject({ person: id }), z.strictObject({ group: id })]),
    text,
  }),
  follow: z.strictObject({ exchange: id, text }),
  reply: z.strictObject({ text }),
  propose: z.strictObject({ text }),
  look: z.strictObject({
    what: name,
    with: z
      .record(z.string().min(1).max(100), z.union([z.string().max(500), z.number(), z.boolean()]))
      .optional(),
  }),
  ask: z.strictObject({
    question: z.string().trim().min(1).max(250),
    options: z.array(z.string().trim().min(1).max(60)).min(1).max(4).optional(),
    work: z.string().trim().min(1).max(1_000).optional(),
  }),
  give: z.strictObject({
    text,
    files: z.array(z.string().trim().min(1).max(200)).min(1).max(12).optional(),
  }),
  read: z.strictObject({ exchange: id.optional(), before: id.optional() }),
  done: z.strictObject({ exchange: id }),
} as const satisfies Record<ImCommandName, z.ZodType>

export type ImArguments = {
  [K in ImCommandName]: Readonly<{ command: K; params: z.output<(typeof shapes)[K]> }>
}[ImCommandName]
export type ArgumentsOf<K extends ImCommandName> = Extract<ImArguments, { command: K }>

/** `people` takes one of two forms; as a contract it is one object, since not every model reads a choice at the top. */
const written: Partial<Record<ImCommandName, z.ZodType>> = {
  people: z.strictObject({ name: name.optional(), group: id.optional() }),
}
export function imContract(command: ImCommandName): ParameterContract {
  const { $schema: _dialect, ...schema } = z.toJSONSchema(
    written[command] ?? shapes[command],
  ) as Record<string, unknown>
  return { schema: tree(schema), vocabulary, descriptions: [] }
}

const strictJson = createDefaultParameterCodec(limits)
/** Parses the params of one command. A field the command does not have is invalid: it is never dropped silently. */
export function imParameterCodec(command: ImCommandName): ParameterCodec<ImArguments> {
  if ('failure' in strictJson) throw new TypeError(strictJson.failure.reason)
  const base = strictJson.ok
  return {
    adoption: imAdoption,
    parse(input) {
      const read = base.parse(input)
      if ('failure' in read) return read
      const value: unknown = JSON.parse(writeJsonText(read.ok))
      const parsed = shapes[command].safeParse(value)
      if (parsed.success) return succeed({ command, params: parsed.data } as ImArguments)
      const problems = argumentProblems(parsed.error.issues, value)
      return fail({ kind: 'invalid', reason: 'arguments', problems })
    },
  }
}
