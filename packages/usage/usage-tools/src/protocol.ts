import { z } from 'zod'
import { readJsonText, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ParameterContract } from '@omne-harness/tool-contract'
import {
  createDefaultParameterCodec,
  describedAdoption,
  type ParameterCodec,
} from '@omne-harness/tool-contract/provider'
import { USAGE_BUCKETS, USAGE_DIMENSIONS } from '@omne-harness/usage-contract'
import type { UsageToolQueryInput, UsageToolRecordsInput } from './port.ts'

export const usageAdoption = describedAdoption({
  owner: '@omne-harness/usage-tools',
  name: 'usage-protocol',
  revision: '1',
  changes: 'One declaration with the command named in the call; reads of one session only.',
})
const vocabulary = describedAdoption({
  owner: '@omne-harness/usage-tools',
  name: 'json-schema',
  revision: '2020-12',
  dialect: 'https://json-schema.org/draft/2020-12/schema',
})
const limits = {
  maxBytes: 65_536,
  maxDepth: 8,
  maxItems: 64,
  maxMembers: 16,
  maxStringLength: 4096,
  maxNumberLength: 32,
}

export function tree(value: unknown): JsonValue {
  const read = readJsonText(JSON.stringify(value), limits)
  if (read.kind !== 'ok') throw new TypeError('Usage protocol JSON is not bounded')
  return read.value
}

export const usageCommandNames = ['help', 'query', 'records'] as const
export type UsageCommandName = (typeof usageCommandNames)[number]
export type UsageArguments =
  | Readonly<{ kind: 'help'; name?: string }>
  | Readonly<{ kind: 'query'; input: UsageToolQueryInput }>
  | Readonly<{ kind: 'records'; input: UsageToolRecordsInput }>

const PAGE = 50
const PAGE_MAX = 100
const session = z.string().min(1).max(256).optional()
const instant = z.iso.datetime({ offset: true }).optional()
const PARSERS = {
  help: z.strictObject({ name: z.enum(usageCommandNames).optional() }),
  query: z
    .strictObject({
      session,
      from: instant,
      to: instant,
      zone: z.string().min(1).max(64).default('UTC'),
      bucket: z.enum(USAGE_BUCKETS).default('none'),
      group_by: z.array(z.enum(USAGE_DIMENSIONS)).max(2).default(['model']),
    })
    .refine(({ bucket, from }) => bucket === 'none' || from !== undefined, {
      message: 'a bucket cuts a range that starts somewhere: give from with bucket',
    }),
  records: z.strictObject({
    session,
    from: instant,
    to: instant,
    cursor: z.string().min(1).optional(),
    limit: z.int().min(1).max(PAGE_MAX).default(PAGE),
  }),
} as const

type Params<N extends UsageCommandName> = z.infer<(typeof PARSERS)[N]>

const spanOf = (params: Params<'query'> | Params<'records'>) => ({
  session: params.session ?? null,
  from: params.from ?? null,
  to: params.to ?? null,
})
const BUILD: { readonly [N in UsageCommandName]: (params: Params<N>) => UsageArguments } = {
  help: params =>
    params.name === undefined ? { kind: 'help' } : { kind: 'help', name: params.name },
  query: params => ({
    kind: 'query',
    input: {
      ...spanOf(params),
      zone: params.zone,
      bucket: params.bucket,
      groupBy: params.group_by,
    },
  }),
  records: params => ({
    kind: 'records',
    input: { ...spanOf(params), cursor: params.cursor ?? null, limit: params.limit },
  }),
}

const SESSION = 'A session id, as Sessions gives it. The session this call runs in when omitted.'
const FROM =
  'Only what was used at or after this instant, as 2026-11-19T08:00:00Z. From the first use when omitted.'
const TO = 'Only what was used before this instant. Up to now when omitted.'
type Command = Readonly<{
  name: UsageCommandName
  summary: string
  properties: Readonly<Record<string, unknown>>
  required: readonly string[]
  descriptions: Readonly<Record<string, string>>
}>
const text = { type: 'string' }

export const usageCommands: readonly Command[] = [
  {
    name: 'help',
    summary: 'Read command usage.',
    properties: { name: { type: 'string', enum: usageCommandNames } },
    required: [],
    descriptions: { name: 'Command name. Omit for the complete menu.' },
  },
  {
    name: 'query',
    summary:
      'What one session used and cost, summed: calls, tokens, cost by unit, in total and by group.',
    properties: {
      session: text,
      from: text,
      to: text,
      zone: text,
      bucket: { type: 'string', enum: USAGE_BUCKETS },
      group_by: {
        type: 'array',
        items: { type: 'string', enum: USAGE_DIMENSIONS },
        maxItems: 2,
        uniqueItems: true,
      },
    },
    required: [],
    descriptions: {
      session: SESSION,
      from: FROM,
      to: TO,
      zone: 'The IANA time zone the buckets are cut in, as Asia/Shanghai; UTC when omitted.',
      bucket: 'Also give the sums per hour, day, week or month; none when omitted. Needs from.',
      group_by: 'Up to two of source, model, provider, purpose, tool, session; model when omitted.',
    },
  },
  {
    name: 'records',
    summary:
      'The model requests and tool calls of one session, one by one; read on while next is set.',
    properties: {
      session: text,
      from: text,
      to: text,
      cursor: text,
      limit: { type: 'integer', minimum: 1, maximum: PAGE_MAX },
    },
    required: [],
    descriptions: {
      session: SESSION,
      from: FROM,
      to: TO,
      cursor:
        'The next value of the previous page, with the same session, from and to; omit for the first page. A page can hold few records, or none, and still give a next: the records end when next is none.',
      limit: `At most this many records, 1 to ${String(PAGE_MAX)}; ${String(PAGE)} when omitted.`,
    },
  },
]

function commandNamed(name: UsageCommandName): Command {
  const command = usageCommands.find(candidate => candidate.name === name)
  if (command === undefined) throw new TypeError(`Usage has no command ${name}`)
  return command
}

export function usageContract(name: UsageCommandName): ParameterContract {
  const command = commandNamed(name)
  return {
    schema: tree({
      type: 'object',
      additionalProperties: false,
      properties: command.properties,
      required: command.required,
    }),
    vocabulary,
    descriptions: Object.entries(command.descriptions).map(([path, text]) => ({ path, text })),
  }
}

const strictJson = createDefaultParameterCodec(limits)

/** Parses one command's params: unknown fields, missing fields and bad values are invalid. */
export function usageParameterCodec(name: UsageCommandName): ParameterCodec<UsageArguments> {
  if ('failure' in strictJson) throw new TypeError(strictJson.failure.reason)
  const base = strictJson.ok
  return {
    adoption: usageAdoption,
    parse(input) {
      const read = base.parse(input)
      if ('failure' in read) return read
      const params = PARSERS[name].safeParse(JSON.parse(writeJsonText(read.ok)))
      if (!params.success) {
        const issue = params.error.issues[0]
        const at = issue?.path.join('.') ?? ''
        return fail({
          kind: 'invalid',
          reason: `${at === '' ? '' : `${at}: `}${issue?.message ?? 'invalid'}`,
        })
      }
      return succeed((BUILD[name] as (params: unknown) => UsageArguments)(params.data))
    },
  }
}
