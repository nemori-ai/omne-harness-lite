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
const asks = z.array(says).min(1).max(50)
/** What holds throughout is read at every step: more than these nobody keeps to. */
const rules = z.array(says).min(1).max(20)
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
  show: z.strictObject({
    asks: askIds.optional(),
    words: z.array(itemIdSchema).min(1).max(200).optional(),
  }),
  open: z.strictObject({
    why: z.string().trim().min(1).max(500),
    asks,
    rules: rules.optional(),
  }),
  record: z.strictObject({
    words: z.union([z.literal('new'), z.array(itemIdSchema).max(200)]),
    asks: asks.optional(),
    rules: rules.optional(),
    changes: z
      .array(z.strictObject({ ask: askIdSchema, says, looser: z.boolean().optional() }))
      .min(1)
      .optional(),
    drops: askIds.optional(),
    reopens: z
      .array(z.strictObject({ ask: askIdSchema, why: says }))
      .min(1)
      .optional(),
    answers: askIds.optional(),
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

const NUMBERED = /^([RWC][1-9][0-9]*)(?![0-9])/u
const numberOf = (given: unknown): unknown =>
  typeof given === 'string' ? (NUMBERED.exec(given.trim())?.[1] ?? given) : given
const isPlain = (given: unknown): given is Readonly<Record<string, unknown>> =>
  typeof given === 'object' && given !== null && !Array.isArray(given)
const each = (given: unknown, one: (item: unknown) => unknown): unknown =>
  Array.isArray(given) ? given.map(one) : given
const wording = (given: unknown): unknown =>
  typeof given === 'string' ? given.replace(/^R[1-9][0-9]*[\s:：.、]+/u, '') : given
const aboutAsk = (given: unknown): unknown =>
  isPlain(given)
    ? {
        ...given,
        ask: numberOf(given['ask']),
        ...(given['again'] === '' ? { again: null } : {}),
      }
    : given

/** An agent names an ask by the whole line it reads: the number at its start is what is meant. A new wording needs no number. */
function tidied(name: LongRunCommandName, given: unknown): unknown {
  if (!isPlain(given)) return given
  const isNew = name === 'open' || name === 'record'
  const byField: Readonly<Record<string, (value: unknown) => unknown>> = {
    ask: numberOf,
    words: value => each(value, numberOf),
    rules: value => each(value, wording),
    drops: value => each(value, numberOf),
    answers: value => each(value, numberOf),
    changes: value => each(value, aboutAsk),
    reopens: value => each(value, aboutAsk),
    next: value => each(value, aboutAsk),
    asks: value => each(value, name === 'done' ? aboutAsk : isNew ? wording : numberOf),
  }
  const read = Object.fromEntries(
    Object.entries(given).map(([key, value]) => [key, byField[key]?.(value) ?? value]),
  )
  return name === 'show' ? shownOnly(read) : read
}

/** A word named among the asks is a word to be shown. A change has nothing more to show than its line in the list. */
function shownOnly({ asks: named, words = [], ...read }: Record<string, unknown>): unknown {
  const isOf = (kind: RegExp) => (id: unknown) => typeof id === 'string' && kind.test(id)
  const given = Array.isArray(named) ? named : []
  const kept = Array.isArray(named) ? given.filter(id => !isOf(/^[WC][1-9]/u)(id)) : named
  const said = Array.isArray(words) ? [...words, ...given.filter(isOf(/^W[1-9]/u))] : words
  const isNone = (list: unknown) => Array.isArray(list) && list.length === 0
  return {
    ...read,
    ...(kept === undefined || (isNone(kept) && given.length > 0) ? {} : { asks: kept }),
    ...(isNone(said) ? {} : { words: said }),
  }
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
      const value = tidied(name, JSON.parse(writeJsonText(read.ok)))
      const parsed = shapes[name].safeParse(value)
      if (parsed.success) return succeed({ command: name, params: parsed.data } as LongRunArguments)
      const problems = argumentProblems(parsed.error.issues, value)
      return fail({ kind: 'invalid', reason: 'arguments', problems })
    },
  }
}
