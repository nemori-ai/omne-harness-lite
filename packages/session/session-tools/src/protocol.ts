import { z } from 'zod'
import { readJsonText, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ParameterContract } from '@omne-harness/tool-contract'
import {
  argumentProblems,
  createDefaultParameterCodec,
  describedAdoption,
  type ParameterCodec,
} from '@omne-harness/tool-contract/provider'
import type { SessionsListInput, SessionsSearchInput } from './port.ts'

export const sessionsAdoption = describedAdoption({
  owner: '@omne-harness/session-tools',
  name: 'sessions-protocol',
  revision: '1',
  changes: 'One declaration with the command named in the call; reads of the tenant sessions only.',
})
const vocabulary = describedAdoption({
  owner: '@omne-harness/session-tools',
  name: 'json-schema',
  revision: '2020-12',
  dialect: 'https://json-schema.org/draft/2020-12/schema',
})
const limits = {
  maxBytes: 65_536,
  maxDepth: 8,
  maxItems: 128,
  maxMembers: 16,
  maxStringLength: 4096,
  maxNumberLength: 32,
}

export function tree(value: unknown): JsonValue {
  const read = readJsonText(JSON.stringify(value), limits)
  if (read.kind !== 'ok') throw new TypeError('Sessions protocol JSON is not bounded')
  return read.value
}

export const sessionsCommandNames = ['help', 'list', 'search', 'show', 'read'] as const
export type SessionsCommandName = (typeof sessionsCommandNames)[number]
export const SEARCHABLE_KINDS = [
  'message.user',
  'message.assistant',
  'message.tool',
  'message.system_reminder',
  'message.tool_internal',
  'message.compaction',
] as const
export const SEARCH_PARTS = ['words', 'thinking', 'call'] as const
export type SessionsArguments =
  | Readonly<{ kind: 'help'; name?: string }>
  | Readonly<{ kind: 'list'; input: SessionsListInput }>
  | Readonly<{ kind: 'show'; session: string }>
  | Readonly<{
      kind: 'read'
      session: string
      cursor: string | null
      backward: boolean
      inherited: boolean
      after: string | null
      at: string | null
      segment: number | null
    }>
  | Readonly<{ kind: 'search'; input: SessionsSearchInput }>

const PAGE = 20
const cursor = z.string().min(1).optional()
const limit = z.int().min(1).max(50).optional()
const session = z.string().min(1).max(256)
const nth = z.int().min(1).optional()
const instant = z.iso.datetime({ offset: true }).optional()
const isGiven = (value: unknown): boolean => value !== undefined
const conversationsOf = (
  given: Readonly<{ session?: string | undefined; sessions?: readonly string[] | undefined }>,
) => (given.session === undefined ? given.sessions : [given.session])
const PARSERS = {
  help: z.strictObject({ name: z.enum(sessionsCommandNames).optional() }),
  list: z.strictObject({
    archived: z.boolean().optional(),
    title: z.string().min(1).optional(),
    relation: z.enum(['main', 'child', 'handoff']).optional(),
    parent: session.optional(),
    attendance: z.enum(['attended', 'unattended']).optional(),
    definition: z.string().min(1).max(200).optional(),
    cursor,
    limit,
  }),
  show: z.strictObject({ session }),
  read: z
    .strictObject({
      session,
      cursor,
      backward: z.boolean().optional(),
      inherited: z.boolean().optional(),
      after: z.string().min(1).max(256).optional(),
      at: z.string().min(1).max(256).optional(),
      session_number: nth,
    })
    .refine(
      ({ after, at, cursor: next, backward, inherited }) =>
        [after, at, next].filter(start => start !== undefined).length <= 1 &&
        ((after ?? at) === undefined || (backward !== true && inherited !== true)),
      {
        message:
          'at, after and cursor each say where a reading starts: give one of them, and at or after without backward and inherited',
      },
    )
    .refine(params => params.session_number === undefined || params.inherited !== true, {
      message: 'session_number names a session of this conversation: give it without inherited',
    }),
  search: z
    .strictObject({
      text: z.string().min(1).max(2000).optional(),
      text_elsewhere: z.string().min(1).max(2000).optional(),
      exact: z.union([z.string().min(1), z.array(z.string().min(1)).min(1).max(8)]).optional(),
      regex: z.string().min(1).optional(),
      case_sensitive: z.boolean().optional(),
      session: session.optional(),
      sessions: z.array(session).min(1).max(64).optional(),
      session_number: nth,
      archived: z.enum(['unarchived', 'archived', 'all']).default('all'),
      from: instant,
      to: instant,
      kinds: z.array(z.enum(SEARCHABLE_KINDS)).min(1).max(6).default([]),
      parts: z.array(z.enum(SEARCH_PARTS)).min(1).max(3).default([]),
      workspace: z.string().min(1).max(4096).optional(),
      cursor,
      limit: z.int().min(1).max(50).default(PAGE),
    })
    .refine(({ text, exact, regex }) => [text, exact, regex].filter(isGiven).length === 1, {
      message: 'give exactly one of text, exact and regex',
    })
    .refine(
      ({ text, cursor: next, case_sensitive: exactly }) =>
        text === undefined || !(isGiven(next) || exactly === true),
      {
        message:
          'text gives one page and ignores case: cursor and a true case_sensitive go with exact and regex',
      },
    )
    .refine(params => params.text_elsewhere === undefined || params.text !== undefined, {
      message: 'text_elsewhere stands beside text: give it with text',
    })
    .refine(params => params.session === undefined || params.sessions === undefined, {
      message: 'session is one conversation and sessions are several: give one of them',
    })
    .refine(
      params => params.session_number === undefined || conversationsOf(params)?.length === 1,
      {
        message: 'session_number is a session of one conversation: give that one as session',
      },
    ),
} as const

type Params<N extends SessionsCommandName> = z.infer<(typeof PARSERS)[N]>

function contentOf(params: Params<'search'>): SessionsSearchInput['content'] {
  const { text, text_elsewhere: elsewhere, exact, regex } = params
  const { case_sensitive: caseSensitive = false } = params
  if (text !== undefined)
    return { kind: 'closest', text, ...(elsewhere === undefined ? {} : { elsewhere }) }
  if (exact === undefined) return { kind: 'regex', pattern: regex ?? '', caseSensitive }
  const all = typeof exact === 'string' ? [exact] : exact
  return { kind: 'literals', all, caseSensitive }
}
const BUILD: { readonly [N in SessionsCommandName]: (params: Params<N>) => SessionsArguments } = {
  help: params =>
    params.name === undefined ? { kind: 'help' } : { kind: 'help', name: params.name },
  list: params => ({
    kind: 'list',
    input: {
      archived: params.archived ?? false,
      title: params.title ?? null,
      relation: params.relation ?? null,
      parent: params.parent ?? null,
      attendance: params.attendance ?? null,
      definition: params.definition ?? null,
      cursor: params.cursor ?? null,
      limit: params.limit ?? PAGE,
    },
  }),
  show: params => ({ kind: 'show', session: params.session }),
  read: params => ({
    kind: 'read',
    session: params.session,
    cursor: params.cursor ?? null,
    backward: params.backward ?? false,
    inherited: params.inherited ?? false,
    after: params.after ?? null,
    at: params.at ?? null,
    segment: params.session_number ?? null,
  }),
  search: params => ({
    kind: 'search',
    input: {
      content: contentOf(params),
      sessions: conversationsOf(params) ?? null,
      segment: params.session_number ?? null,
      archived: params.archived,
      from: params.from ?? null,
      to: params.to ?? null,
      kinds: params.kinds,
      parts: params.parts,
      workspace: params.workspace ?? null,
      cursor: params.cursor ?? null,
      limit: params.limit,
    },
  }),
}

const SESSION = 'A session id, as list, show or a search hit gives it.'
const NTH =
  'Only this session of the conversation, the first being 1. A conversation goes on under one id when its context is handed over to a new session; one that never was has only session 1.'
const CURSOR = 'The next value of the previous page; omit for the first page.'
const LIMIT = 'At most this many items, 1 to 50; 20 when omitted.'
type Command = Readonly<{
  name: SessionsCommandName
  summary: string
  properties: Readonly<Record<string, unknown>>
  required: readonly string[]
  descriptions: Readonly<Record<string, string>>
}>
const text = { type: 'string' }
const ordinal = { type: 'integer', minimum: 1 }
const page = { type: 'integer', minimum: 1, maximum: 50 }

export const sessionsCommands: readonly Command[] = [
  {
    name: 'help',
    summary: 'Read command usage.',
    properties: { name: { type: 'string', enum: sessionsCommandNames } },
    required: [],
    descriptions: { name: 'Command name. Omit for the complete menu.' },
  },
  {
    name: 'list',
    summary: 'List the sessions of this user, the open ones or the archived ones, newest first.',
    properties: {
      archived: { type: 'boolean' },
      title: text,
      relation: { type: 'string', enum: ['main', 'child', 'handoff'] },
      parent: text,
      attendance: { type: 'string', enum: ['attended', 'unattended'] },
      definition: text,
      cursor: text,
      limit: page,
    },
    required: [],
    descriptions: {
      archived: 'true lists the archived sessions; false or omitted lists the others.',
      title: 'Keep the sessions whose title contains this text.',
      relation: 'Filter by lineage relation: main, child, or handoff.',
      parent: 'Keep only sessions created under this parent session id.',
      attendance: 'Filter by attendance: attended or unattended.',
      definition: 'Keep only sessions running this Agent definition name.',
      cursor: CURSOR,
      limit: LIMIT,
    },
  },
  {
    name: 'search',
    summary:
      'Find messages in the sessions of this user: by what they are about, exact words or a regular expression.',
    properties: {
      text,
      text_elsewhere: text,
      exact: { oneOf: [text, { type: 'array', items: text, minItems: 1, maxItems: 8 }] },
      regex: text,
      case_sensitive: { type: 'boolean' },
      session: text,
      sessions: { type: 'array', items: text, minItems: 1, maxItems: 64 },
      session_number: ordinal,
      archived: { type: 'string', enum: ['unarchived', 'archived', 'all'] },
      from: text,
      to: text,
      kinds: { type: 'array', items: { type: 'string', enum: SEARCHABLE_KINDS }, minItems: 1 },
      parts: { type: 'array', items: { type: 'string', enum: SEARCH_PARTS }, minItems: 1 },
      workspace: text,
      cursor: text,
      limit: page,
    },
    required: [],
    descriptions: {
      text: 'What you look for, in your own words: a question or the words you expect. The messages that come closest, closest first; not every word has to be there, and rare ones count for more.',
      text_elsewhere:
        'With text: the same in every other language the sessions are in, as history_in of an answer names them: for each, ten or more telling words a message would hold, other words for them included; where a language bends or joins its words, the part their forms share. Words are matched as written, inside longer ones too, so what was said in another language is found by these only.',
      exact:
        'A word or phrase, or a list of them that must all stand in one message as written: every such message, newest first. For a name, a path, or to be sure that nothing is left out.',
      regex: 'A regular expression one message must match: every such message, newest first.',
      case_sensitive: 'With exact and regex: match case exactly; false when omitted.',
      session: 'Search only this session; all of them when omitted.',
      sessions: 'Search only these sessions, in place of session.',
      session_number: `${NTH} Give the conversation as session.`,
      archived: 'unarchived, archived or all; all when omitted.',
      from: 'Only messages at or after this instant, as 2026-11-19T08:00:00Z.',
      to: 'Only messages at or before this instant.',
      kinds: 'Which messages; user, assistant, tool and reminder messages when omitted.',
      parts:
        'words said, thinking, or the call of a tool with its arguments; all of them when omitted.',
      workspace:
        'Only sessions that have this workspace attached now: its directory as an absolute path, or its id.',
      cursor: `${CURSOR} With exact and regex.`,
      limit: LIMIT,
    },
  },
  {
    name: 'show',
    summary: 'One session as the list shows it: title, state, times and archive.',
    properties: { session: text },
    required: ['session'],
    descriptions: { session: SESSION },
  },
  {
    name: 'read',
    summary: 'Read the messages of one session, a page at a time.',
    properties: {
      session: text,
      cursor: text,
      backward: { type: 'boolean' },
      inherited: { type: 'boolean' },
      after: text,
      at: text,
      session_number: ordinal,
    },
    required: ['session'],
    descriptions: {
      session: SESSION,
      cursor: CURSOR,
      after:
        'A position of this session, as an item of a page or the since of a Job names it: reading starts with what was recorded after it. Not with cursor, backward or inherited.',
      at: 'The position of a search hit: reading starts a little before it and goes on past it, so you see what it answered and what came of it. In place of after.',
      backward:
        'true starts at the newest message and goes back; false or omitted starts at the first.',
      inherited:
        'true, for a session forked from another (a spawned agent): first the conversation it started from, each item under the session it is of; not with backward.',
      session_number: `${NTH} Keep it when you go on with after; cursor goes on in it by itself.`,
    },
  },
]

function commandNamed(name: SessionsCommandName): Command {
  const command = sessionsCommands.find(candidate => candidate.name === name)
  if (command === undefined) throw new TypeError(`Sessions has no command ${name}`)
  return command
}

export function sessionsContract(name: SessionsCommandName): ParameterContract {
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
export function sessionsParameterCodec(
  name: SessionsCommandName,
): ParameterCodec<SessionsArguments> {
  if ('failure' in strictJson) throw new TypeError(strictJson.failure.reason)
  const base = strictJson.ok
  return {
    adoption: sessionsAdoption,
    parse(input) {
      const read = base.parse(input)
      if ('failure' in read) return read
      const value: unknown = JSON.parse(writeJsonText(read.ok))
      const params = PARSERS[name].safeParse(value)
      if (!params.success) {
        const problems = argumentProblems(params.error.issues, value)
        return fail({ kind: 'invalid', reason: 'arguments', problems })
      }
      return succeed((BUILD[name] as (params: unknown) => SessionsArguments)(params.data))
    },
  }
}
