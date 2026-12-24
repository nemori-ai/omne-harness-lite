import type { JsonValue } from '@omne-harness/json-text'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { defineSchema, jsonSchemaDefinition } from '@omne-harness/schema-provider'
import { canonicalDigest } from '@omne-harness/tool'
import type {
  Adoption,
  ParameterContract,
  ProgramCallFailure,
  ToolProgramAccess,
  ToolProgramDeclaration,
  ToolReleaseDescriber,
  ToolReleaseTargeter,
  ToolResult,
  ToolReturnDeclaration,
} from '@omne-harness/tool-contract'
import {
  callContextOf,
  defineToolOperation,
  describedAdoption,
  isProgramCall,
  type CheckpointedToolExecutor,
  type ParameterCodec,
  type ToolExecutionContext,
  type ToolMessageContentBlock,
  type ToolOperation,
  type ToolOperationParameters,
  type ToolProgramOutput,
  type ToolSegmentContext,
  type ToolWaitContract,
} from '@omne-harness/tool-contract/provider'
import { adoption as vocabulary, tree } from './protocol.ts'
import { textBody, textReturns } from './returns.ts'
import { bounded, utf8Length } from './text.ts'

/** How one command faces a program: it gives a value of `schema`, or is closed. `value`: closed, and its answer has a value every caller is given. `grouped`: closed, and its answer may name the group it folds with. */
export type ProgramSide =
  | Readonly<{ kind: 'data'; schema: object; external: boolean; unless?: readonly string[] }>
  | Readonly<{ kind: 'value'; schema: object; external: boolean }>
  | Readonly<{ kind: 'closed'; grouped?: true }>

/** What a command answers: the text a reader gets and, when the answer has one, the value a program gets. */
export type Answer = Readonly<{
  text: string
  data?: unknown
  failure?: ProgramCallFailure
  ephemeralGroup?: string
}>

/** The most one value handed to a program may take as JSON text. */
export const PROGRAM_DATA_MAX_BYTES = 8 * 1024 * 1024
const FAILURE_MESSAGE_MAX_BYTES = 8192

const programContract = describedAdoption({
  owner: '@omne-harness/tool-definitions',
  name: 'program-data-json',
  revision: '1',
  changes: 'The value a command gives a program, as one JSON value described by its schema.',
})
const answerCodec = describedAdoption({
  owner: '@omne-harness/tool-definitions',
  name: 'answer-json',
  revision: '1',
  changes: 'An answer as UTF-8 JSON: the text for a reader and the value for a program.',
})

export function programAccess(side: ProgramSide): ToolProgramAccess {
  return side.kind === 'data' ? { kind: 'open', unless: side.unless ?? [] } : { kind: 'closed' }
}

function toJson(value: unknown): JsonValue {
  if (value === null) return { kind: 'null' }
  if (typeof value === 'string') return { kind: 'string', value }
  if (typeof value === 'boolean') return { kind: 'boolean', value }
  if (typeof value === 'number' && Number.isFinite(value))
    return { kind: 'number', lexeme: String(value) }
  if (Array.isArray(value)) return { kind: 'array', items: value.map(toJson) }
  if (typeof value !== 'object') throw new TypeError('A program value must be JSON')
  const entries = Object.entries(value).filter(([, member]) => member !== undefined)
  return {
    kind: 'object',
    entries: entries.map(([key, member]) => ({ key, value: toJson(member) })),
  }
}

type Data = Exclude<ProgramSide, { kind: 'closed' }>
type Kept = Data | Readonly<{ kind: 'closed'; grouped: true }>
const kept = (side: ProgramSide | undefined): side is Kept =>
  side !== undefined && (side.kind !== 'closed' || side.grouped === true)
const idOf = (name: string) => `@omne-harness/tool-definitions/program/${name}`

function declared(name: string, side: Data): Extract<ToolProgramDeclaration, { kind: 'json' }> {
  const id = idOf(name)
  return {
    kind: 'json',
    contract: programContract,
    schema: {
      id,
      revision: '1',
      digest: canonicalDigest({ id, revision: '1', document: side.schema }),
    },
    definition: { schema: tree(side.schema), vocabulary, descriptions: [] },
    maxBytes: PROGRAM_DATA_MAX_BYTES,
    external: side.external,
  }
}

function answerReturns(
  name: string,
  side: Kept,
): Extract<ToolReturnDeclaration, { kind: 'ordinary' }> {
  const id = side.kind === 'data' ? `${idOf(name)}/answer` : 'answer-output'
  const document = { type: 'object', required: ['text'], properties: { text: { type: 'string' } } }
  return {
    kind: 'ordinary',
    value: {
      kind: 'encoded-value',
      codec: answerCodec,
      value: {
        identity: { id, revision: '1', digest: canonicalDigest({ id, revision: '1', document }) },
        definition: { schema: tree(document), vocabulary, descriptions: [] },
      },
    },
    program: side.kind === 'closed' ? { kind: 'none' } : declared(name, side),
    body: textBody,
    offloading: { inline: { kind: 'system' }, retention: { kind: 'system' } },
  }
}

function isAnswer(value: unknown): value is Answer {
  return (
    typeof value === 'object' && value !== null && typeof Reflect.get(value, 'text') === 'string'
  )
}

function programOf(name: string, side: Data) {
  const identity = declared(name, side).schema
  return {
    kind: 'json',
    adoption: programContract,
    schema: {
      identity,
      maxBytes: PROGRAM_DATA_MAX_BYTES,
      ref: defineSchema<unknown>({
        id: identity.id,
        load: async () =>
          jsonSchemaDefinition<unknown>({
            document: side.schema as Readonly<Record<string, unknown>>,
            numbers: 'exact-or-reject',
          }),
      }),
    },
  } as const
}

const shortly = (failure: ProgramCallFailure, maximum: number): ProgramCallFailure => ({
  ...failure,
  message: bounded(failure.message, Math.min(maximum, FAILURE_MESSAGE_MAX_BYTES)),
})

export type BlocksAnswer = Readonly<{
  result: ToolResult<ToolMessageContentBlock>
  data?: unknown
  failure?: ProgramCallFailure
}>

export function blocksSide(name: string, side: ProgramSide | undefined, maximum: number) {
  if (side === undefined || side.kind === 'closed') return undefined
  const { contract, schema } = declared(name, side)
  return {
    returns: declared(name, side),
    program: programOf(name, side),
    given(
      { result, data, failure }: BlocksAnswer,
      call: ToolExecutionContext | ToolSegmentContext,
    ) {
      if (!isProgramCall(callContextOf(call) as ToolExecutionContext)) return result
      if (failure !== undefined)
        return { ...result, data: { kind: 'none', failure: shortly(failure, maximum) } } as const
      if (data === undefined) return result
      return { ...result, data: { kind: 'json', contract, schema, value: toJson(data) } } as const
    },
  }
}

function programOutput(name: string, side: Data): ToolProgramOutput<Answer> {
  return {
    ...programOf(name, side),
    failure: value => value.failure,
    encode: value => succeed(value.data === undefined ? null : toJson(value.data)),
  }
}

function answerParts(name: string, side: Kept, maximum: number) {
  const program: ToolProgramOutput<Answer> =
    side.kind === 'closed' ? { kind: 'none' } : programOutput(name, side)
  return {
    codec: {
      adoption: answerCodec,
      encode: (value: unknown) =>
        isAnswer(value)
          ? succeed(new TextEncoder().encode(JSON.stringify(value)))
          : fail({ reason: 'answer-required' }),
      decode: (bytes: Uint8Array) => {
        try {
          const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
          return isAnswer(value) ? succeed(value) : fail({ reason: 'answer-required' })
        } catch {
          return fail({ reason: 'invalid-answer' })
        }
      },
    },
    output: {
      adoption: answerCodec,
      check: ({ value }: { value: unknown }) =>
        isAnswer(value) && utf8Length(value.text) <= maximum
          ? succeed(value)
          : fail({ reason: 'bounded-answer-required' }),
    },
    renderer: { render: (value: Answer) => succeed(value.text) },
    ephemeralGroup: (value: Answer) => value.ephemeralGroup,
    program,
  }
}

function textParts(adoption: Adoption, maximum: number) {
  return {
    codec: {
      adoption,
      encode: (value: unknown) =>
        typeof value === 'string'
          ? succeed(new TextEncoder().encode(value))
          : fail({ reason: 'text-required' }),
      decode: (bytes: Uint8Array) => {
        try {
          return succeed(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
        } catch {
          return fail({ reason: 'invalid-utf8' })
        }
      },
    },
    output: {
      adoption,
      check: ({ value }: { value: unknown }) =>
        typeof value === 'string' && utf8Length(value) <= maximum
          ? succeed(value)
          : fail({ reason: 'bounded-text-required' }),
    },
    renderer: { render: (value: string) => succeed(value) },
    program: { kind: 'none' } as const,
  }
}

export type CommandOperationSpec<A, E> = Readonly<{
  /** `Tool.command`: it names the schema of the value a program is given. */
  entry: string
  parameters: ParameterContract
  arguments: ParameterCodec<A>
  /** The adoption of the text this tool returns: its codec and its check. */
  text: Adoption
  side: ProgramSide | undefined
  maximum: number
  run(args: A, environment: E, execution: ToolExecutionContext): Promise<Answer>
  describeRelease?: ToolReleaseDescriber<A>
  releaseTarget?: ToolReleaseTargeter<A>
}>

export function commandReturns(entry: string, text: Adoption, side: ProgramSide | undefined) {
  return kept(side) ? answerReturns(entry, side) : textReturns(text)
}

/** One command as an operation: its text is bounded; a command with a value keeps the value whole. */
type Declared = Extract<ToolOperationParameters, { kind: 'declared' }>
type Rejected = Readonly<{ field: string; reason: string }>

export function commandOperation<A, E>(
  spec: CommandOperationSpec<A, E>,
): Outcome<ToolOperation<E, ToolMessageContentBlock, Declared>, Rejected> {
  const { entry, side, maximum, run } = spec
  const parameters = { kind: 'declared', value: spec.parameters } as const
  const common = { kind: 'ordinary', parameters: spec.arguments, waits: [] } as const
  const release = {
    ...(spec.describeRelease === undefined ? {} : { describeRelease: spec.describeRelease }),
    ...(spec.releaseTarget === undefined ? {} : { releaseTarget: spec.releaseTarget }),
  }
  const bound = async (args: A, environment: E, execution: ToolExecutionContext) => {
    const { text, data, failure, ephemeralGroup } = await run(args, environment, execution)
    const shown = bounded(text, maximum)
    const group = ephemeralGroup === undefined ? {} : { ephemeralGroup }
    if (failure !== undefined)
      return {
        text: shown,
        failure: shortly(failure, maximum),
        ...group,
      }
    const given = side?.kind === 'value' || isProgramCall(execution) ? data : undefined
    return given === undefined ? { text: shown, ...group } : { text: shown, data: given, ...group }
  }
  if (kept(side))
    return defineToolOperation<A, Answer, E, ToolMessageContentBlock, Declared>({
      parameters,
      ...release,
      returns: answerReturns(entry, side),
      author: { ...common, executor: { execute: bound }, ...answerParts(entry, side, maximum) },
    })
  return defineToolOperation<A, string, E, ToolMessageContentBlock, Declared>({
    parameters,
    ...release,
    returns: textReturns(spec.text),
    author: {
      ...common,
      executor: { execute: async (...call) => (await bound(...call)).text },
      ...textParts(spec.text, maximum),
    },
  })
}

export function checkpointedCommandOperation<A, E>(
  spec: Pick<
    CommandOperationSpec<A, E>,
    'parameters' | 'arguments' | 'text' | 'maximum' | 'describeRelease' | 'releaseTarget'
  > &
    Readonly<{
      executor: CheckpointedToolExecutor<A, string, E>
      waits: readonly ToolWaitContract<unknown, 'ask' | 'resource'>[]
    }>,
): Outcome<ToolOperation<E, ToolMessageContentBlock, Declared>, Rejected> {
  return defineToolOperation<A, string, E, ToolMessageContentBlock, Declared>({
    parameters: { kind: 'declared', value: spec.parameters },
    ...(spec.describeRelease === undefined ? {} : { describeRelease: spec.describeRelease }),
    ...(spec.releaseTarget === undefined ? {} : { releaseTarget: spec.releaseTarget }),
    returns: textReturns(spec.text),
    author: {
      kind: 'ordinary',
      parameters: spec.arguments,
      waits: spec.waits,
      executor: spec.executor,
      ...textParts(spec.text, spec.maximum),
    },
  })
}
