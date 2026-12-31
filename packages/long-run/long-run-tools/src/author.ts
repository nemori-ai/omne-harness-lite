import { hitlBackgroundWait } from '@omne-harness/human-intervention-tool'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import type { CommandTable, ToolGate } from '@omne-harness/tool-contract'
import {
  commandGuide,
  defineCommandTool,
  defineToolOperation,
  describedAdoption,
  ToolCallError,
  type ToolExecutionContext,
  type ToolImplementationModule,
  type ToolMessageContentBlock,
  type ToolOperation,
  type ToolOperationParameters,
} from '@omne-harness/tool-contract/provider'
import { z } from 'zod'
import {
  longRunAdoption,
  longRunCommandNames,
  longRunContract,
  longRunParameterCodec,
  tree,
  type LongRunArguments,
  type LongRunCommandName,
} from './protocol.ts'
import { describeOpen } from './release.ts'
import { askingExecutor, reach, run } from './running.ts'
import { longRunDescription, longRunSummaries } from './words.ts'

/** Opening is the person's to allow, whatever mode the conversation is in; a no is for the whole conversation. */
export const LONG_RUN_GATES: readonly ToolGate[] = [
  { id: 'open', title: '开启长程', default: 'ask', ceiling: 'ask', refusedFor: 'session' },
  { id: 'write', title: '记长程的账', default: 'auto' },
  { id: 'read', title: '看长程的账', default: 'auto' },
]
const GATE_OF: Readonly<Record<LongRunCommandName, string>> = {
  help: 'read',
  show: 'read',
  open: 'open',
  record: 'write',
  done: 'write',
  wait: 'write',
}
/** Where a conversation has a book, and where it has none. */
export const OPEN_CONDITIONS = ['long-run-open'] as const
export const CLOSED_CONDITIONS = ['long-run-not-open'] as const
const CONDITIONS_OF: Readonly<Partial<Record<LongRunCommandName, readonly string[]>>> = {
  open: CLOSED_CONDITIONS,
  show: OPEN_CONDITIONS,
  record: OPEN_CONDITIONS,
  done: OPEN_CONDITIONS,
  wait: OPEN_CONDITIONS,
}
const ASKS: ReadonlySet<LongRunCommandName> = new Set(['record', 'wait'])
/** How long a card is waited for in front of the conversation before the call goes to the background. The definition says it, so a deployment cannot change it. */
const ANSWER_IN_FRONT_MS = 3_000
const ENCODING = 'wrapped' as const
const encoder = new TextEncoder()
const text = (name: string, extra: object) =>
  describedAdoption({ owner: '@omne-harness/long-run-tools', name, revision: '1', ...extra })

const returns = {
  kind: 'ordinary',
  value: {
    kind: 'encoded-value',
    codec: longRunAdoption,
    value: {
      identity: {
        id: '@omne-harness/long-run-tools/text',
        revision: '1',
        digest: text('text', { schema: { type: 'string' } }).digest,
      },
      definition: {
        schema: tree({ type: 'string' }),
        vocabulary: longRunAdoption,
        descriptions: [],
      },
    },
  },
  program: { kind: 'none' },
  body: { kind: 'text', codec: text('utf8-text-body', { encoding: 'UTF-8' }) },
  offloading: { inline: { kind: 'system' }, retention: { kind: 'system' } },
} as const

const menu: CommandTable = {
  name: 'LongRun',
  encoding: ENCODING,
  guide: longRunDescription,
  commands: longRunCommandNames.map(name => ({
    name,
    summary: longRunSummaries[name],
    parameters: { kind: 'declared', value: longRunContract(name) },
    returns,
  })),
}

const plainExecutor = {
  async execute(args: LongRunArguments, _environment: null, context: ToolExecutionContext) {
    if (args.command === 'help') return `done LongRun help\n${commandGuide(menu, args.params.name)}`
    if (args.command === 'record' || args.command === 'wait')
      throw new Error(`${args.command} runs through its checkpoint executor`)
    const reached = await reach(context)
    const answer = 'failure' in reached ? reached : await run(reached.ok, args)
    if ('failure' in answer) throw new ToolCallError(answer.failure)
    return answer.ok
  },
}

const constructionSchema = z.strictObject({
  resultMaxBytes: z.int().min(64),
})

function operationOf(name: LongRunCommandName, maximum: number) {
  const asks = ASKS.has(name)
  return defineToolOperation<
    LongRunArguments,
    string,
    null,
    ToolMessageContentBlock,
    Extract<ToolOperationParameters, { kind: 'declared' }>
  >({
    parameters: { kind: 'declared', value: longRunContract(name) },
    returns,
    ...(name === 'open' ? { describeRelease: describeOpen } : {}),
    author: {
      kind: 'ordinary',
      parameters: longRunParameterCodec(name),
      waits: asks ? [hitlBackgroundWait] : [],
      executor: (asks ? askingExecutor : plainExecutor) as typeof plainExecutor,
      codec: {
        adoption: longRunAdoption,
        encode: (value: unknown) =>
          typeof value === 'string'
            ? succeed(encoder.encode(value))
            : fail({ reason: 'text-required' }),
        decode(bytes) {
          try {
            return succeed(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
          } catch {
            return fail({ reason: 'invalid-utf8' })
          }
        },
      },
      output: {
        adoption: longRunAdoption,
        check: ({ value }: { value: unknown }) =>
          typeof value === 'string' && encoder.encode(value).byteLength <= maximum
            ? succeed(value)
            : fail({ reason: 'the LongRun result exceeds resultMaxBytes' }),
      },
      renderer: { render: (value: string) => succeed(value) },
      program: { kind: 'none' },
    },
  })
}

type Commands = Parameters<typeof defineCommandTool<null, ToolMessageContentBlock>>[0]['commands']

export function createLongRunAuthor(
  construction: JsonValue,
): ReturnType<ToolImplementationModule<null, ToolMessageContentBlock>['createAuthor']> {
  const read = constructionSchema.safeParse(JSON.parse(writeJsonText(construction)))
  if (!read.success)
    return fail({
      field: 'construction',
      reason: 'LongRun takes resultMaxBytes',
    })
  const { resultMaxBytes } = read.data
  const operations: Record<string, Commands[string]> = {}
  for (const name of longRunCommandNames) {
    const operation = operationOf(name, resultMaxBytes)
    if ('failure' in operation)
      return fail({ field: 'commands', reason: JSON.stringify(operation.failure) })
    const conditions = CONDITIONS_OF[name]
    operations[name] = {
      summary: longRunSummaries[name],
      operation: operation.ok as ToolOperation<null, ToolMessageContentBlock>,
      release: { gate: GATE_OF[name] },
      readOnly: GATE_OF[name] === 'read',
      ...(ASKS.has(name) ? { background: { unless: [], afterMs: ANSWER_IN_FRONT_MS } } : {}),
      ...(conditions === undefined ? {} : { conditions }),
    }
  }
  const author = defineCommandTool({
    gates: LONG_RUN_GATES,
    implementation: {
      description: longRunDescription,
      backgroundAllowed: true,
      declarations: {
        adoption: longRunAdoption,
        environment: null,
        attachments: [],
        inputModalities: ['text'],
        outputModalities: ['text'],
        settings: null,
      },
    },
    encoding: ENCODING,
    guide: longRunDescription,
    commands: operations,
  })
  return 'failure' in author
    ? fail({ field: 'commands', reason: JSON.stringify(author.failure) })
    : author
}

export const longRunToolModule: ToolImplementationModule<null, ToolMessageContentBlock> = {
  executor: describedAdoption({
    owner: '@omne-harness/long-run-tools',
    name: 'LongRun',
    revision: '1',
    changes:
      'Commands over an attached port; record and wait may wait for the person on a checkpoint.',
  }),
  createAuthor: createLongRunAuthor,
}
