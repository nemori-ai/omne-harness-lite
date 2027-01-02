import { createHash } from 'node:crypto'
import { readJsonText } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import { defineSchema, jsonSchemaDefinition } from '@omne-harness/schema-provider'
import type { ToolProgramAccess, ToolReturnDeclaration } from '@omne-harness/tool-contract'
import {
  describedAdoption,
  type AuthorSegment,
  type CallFailure,
  type CheckpointedToolExecutor,
  type OutputCodec,
  type TextRenderer,
  type ToolProgramOutput,
  type ToolReturnValidator,
} from '@omne-harness/tool-contract/provider'
import type { Outcome } from '@omne-harness/operation-result'
import { agentsAdoption, tree, type AgentsCommandName } from './protocol.ts'

/** What an open command answers: the text a reader gets and, in a program call, the value the text shows. */
export type Said = Readonly<{ text: string; data?: unknown }>

const OWNER = '@omne-harness/dispatch-tools'
/** The most one value handed to a program may take as JSON text: a report is at most this long. */
const DATA_MAX_BYTES = 8 * 1024 * 1024
const LIMITS = {
  maxBytes: DATA_MAX_BYTES,
  maxDepth: 16,
  maxItems: 4096,
  maxMembers: 64,
  maxStringLength: DATA_MAX_BYTES,
  maxNumberLength: 32,
}

const string = { type: 'string' } as const
const stringOrNull = { type: ['string', 'null'] } as const
const object = { type: 'object' } as const
/** The value of each open command is the one its text shows: the dispatch as that command reads it. */
export const DOCUMENTS = {
  dispatch: {
    type: 'object',
    required: ['dispatch', 'session', 'state'],
    properties: {
      dispatch: string,
      session: string,
      state: string,
      report: string,
      reportIs: string,
      truncated: string,
      value: {},
      changes: string,
      without: { type: 'array' },
      expectation: stringOrNull,
      note: string,
    },
  },
  show: {
    type: 'object',
    required: ['dispatch', 'mode', 'agent', 'session', 'dispatcher', 'state', 'delivery'],
    properties: {
      dispatch: string,
      mode: string,
      agent: string,
      session: string,
      dispatcher: string,
      state: string,
      report: object,
      failure: object,
      stop: object,
      interrupted: object,
      name: string,
      kept: string,
      changes: string,
      without: { type: 'array' },
      delivery: stringOrNull,
      expectation: stringOrNull,
    },
  },
  withdraw: {
    type: 'object',
    required: ['dispatch', 'state', 'stop', 'recalled', 'note'],
    properties: {
      dispatch: string,
      state: string,
      stop: { type: ['object', 'null'] },
      recalled: { type: 'boolean' },
      note: string,
    },
  },
} as const
export type OpenCommand = keyof typeof DOCUMENTS

export const isOpen = (name: AgentsCommandName): name is OpenCommand => name in DOCUMENTS
export const programAccessOf = (name: AgentsCommandName): ToolProgramAccess =>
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
  changes: 'The value an Agents command gives a program: the dispatch as the command reads it.',
})
const answerCodec = describedAdoption({
  owner: OWNER,
  name: 'answer-json',
  revision: '1',
  changes: 'An answer as UTF-8 JSON: the text for a reader and the value for a program.',
})
const ANSWER_DOCUMENT = {
  type: 'object',
  required: ['text'],
  properties: { text: string },
} as const

export function openReturns(
  name: OpenCommand,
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
        definition: { schema: tree(ANSWER_DOCUMENT), vocabulary: agentsAdoption, descriptions: [] },
      },
    },
    program: {
      kind: 'json',
      contract: dataContract,
      schema: identityOf(id, DOCUMENTS[name]),
      definition: { schema: tree(DOCUMENTS[name]), vocabulary: agentsAdoption, descriptions: [] },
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

type Parts = Readonly<{
  codec: OutputCodec<Said>
  output: ToolReturnValidator<unknown, Said>
  renderer: TextRenderer<Said>
  program: ToolProgramOutput<Said>
}>

/** The codec, the check, the text and the program value of an open command. */
export function openParts(name: OpenCommand, maximum: number): Parts {
  const document = DOCUMENTS[name]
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
          : fail({ reason: 'the Agents result exceeds resultMaxBytes' }),
    },
    renderer: { render: (value: Said) => succeed(value.text) },
    program: {
      kind: 'json',
      adoption: dataContract,
      schema: {
        identity: identityOf(id, document),
        maxBytes: DATA_MAX_BYTES,
        ref: defineSchema<unknown>({
          id,
          load: async () => jsonSchemaDefinition<unknown>({ document, numbers: 'exact-or-reject' }),
        }),
      },
      encode(value) {
        if (value.data === undefined) return succeed(null)
        const read = readJsonText(JSON.stringify(value.data), LIMITS)
        return read.kind === 'ok' ? succeed(read.value) : fail({ reason: 'data-not-bounded-json' })
      },
    },
  }
}

/** A completed answer's text is its head line and the JSON of its value: every caller gets that value. */
export function said(text: string): Said {
  return { text, data: JSON.parse(text.slice(text.indexOf('\n') + 1)) as unknown }
}

type Segment<R> = Outcome<AuthorSegment<Uint8Array, R>, CallFailure>

/** A segment of the dispatch command as an open command ends it. */
export function saidSegment(segment: Segment<string>): Segment<Said> {
  if ('failure' in segment || segment.ok.kind !== 'completed') return segment as Segment<never>
  return succeed({ kind: 'completed', value: said(segment.ok.value) })
}

export const saidExecutor = <A>(
  executor: CheckpointedToolExecutor<A, string, null>,
): CheckpointedToolExecutor<A, Said, null> => ({
  checkpoint: executor.checkpoint,
  initial: async (args, environment, context) =>
    saidSegment(await executor.initial(args, environment, context)),
  resume: async (input, environment, context) =>
    saidSegment(await executor.resume(input, environment, context)),
})
