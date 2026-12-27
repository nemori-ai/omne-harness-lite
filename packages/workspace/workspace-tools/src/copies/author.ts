import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { CommandTable, ToolGate, ToolProgramAccess } from '@omne-harness/tool-contract'
import { z } from 'zod'
import {
  ToolCallError,
  commandGuide,
  defineCommandTool,
  defineToolOperation,
  describedAdoption,
  type CallFailure,
  type ToolExecutionContext,
  type ToolImplementationModule,
  type ToolMessageContentBlock,
  type ToolOperation,
  type ToolOperationParameters,
} from '@omne-harness/tool-contract/provider'
import { isolatedCopiesOf } from './port.ts'
import {
  copiesAdoption,
  copiesCommandNames,
  copiesContract,
  copiesParameterCodec,
  copiesSummaries,
  copiesTree,
  type CopiesArguments,
  type CopiesCommandName,
} from './protocol.ts'
import { failureOf } from './refusals.ts'

const OWNER = '@omne-harness/workspace-tools'
const NAME = 'IsolatedCopies'
const ENCODING = 'wrapped' as const

const GATES: readonly ToolGate[] = [
  { id: 'read', title: '查看', default: 'auto' },
  { id: 'landing', title: '先不合、没验过也合', default: 'auto' },
  { id: 'undo', title: '退回一次合入、再要回来', default: 'auto' },
  { id: 'copy', title: '退回副本、丢弃、找回', default: 'auto' },
]
const GATE_OF: Readonly<Record<CopiesCommandName, string>> = {
  help: 'read',
  status: 'read',
  show: 'read',
  put_off: 'landing',
  land_unchecked: 'landing',
  undo: 'undo',
  redo: 'undo',
  go_back: 'copy',
  discard: 'copy',
  bring_back: 'copy',
}

const guide = [
  'Work that is done side by side is done in copies of the workspace: each changes files in its own, and the system takes them into the source when the round ends. You do not copy, commit or merge for that. A copy keeps files apart and nothing else: ports, databases and requests that were sent are shared.',
  'When it does not land you are told why in the same round: put that right in your copy and end the round again. put_off is for work that is not to be in the source yet, such as one half of a change; land_unchecked is only for a check that cannot be run here, never for one that failed.',
  'undo takes the files of one landing out of the source and leaves what others did, before and after. Where later changes hang together with it, nothing of the source is changed and you are told the places: take it out there by hand. When a person undid it, that was meant: do not bring it back.',
  'undo and go_back change files alone: requests that were sent, services that were started and changes in a database stay.',
].join('\n\n')

const text = {
  kind: 'ordinary',
  value: {
    kind: 'encoded-value',
    codec: copiesAdoption,
    value: {
      identity: {
        id: `${OWNER}/copies-text`,
        revision: '1',
        digest: describedAdoption({
          owner: OWNER,
          name: 'copies-text',
          revision: '1',
          schema: { type: 'string' },
        }).digest,
      },
      definition: {
        schema: copiesTree({ type: 'string' }),
        vocabulary: copiesAdoption,
        descriptions: [],
      },
    },
  },
  program: { kind: 'none' },
  body: {
    kind: 'text',
    codec: describedAdoption({
      owner: OWNER,
      name: 'utf8-text-body',
      revision: '1',
      encoding: 'UTF-8',
    }),
  },
  offloading: { inline: { kind: 'system' }, retention: { kind: 'system' } },
} as const

const menu: CommandTable = {
  name: NAME,
  encoding: ENCODING,
  guide,
  commands: copiesCommandNames.map(name => ({
    name,
    summary: copiesSummaries[name],
    parameters: { kind: 'declared', value: copiesContract(name) },
    returns: text,
  })),
}

const NOT_SET_UP: CallFailure = {
  kind: 'closed',
  why: 'copies are not set up for this session',
  instead: 'go on without them, and tell the person',
}

export async function answerIsolatedCopies(
  asked: CopiesArguments,
  context: Pick<ToolExecutionContext, 'signal'>,
): Promise<Outcome<string, CallFailure>> {
  if (asked.command === 'help') {
    const { name } = asked.params
    return succeed(
      `done ${NAME} help${name === undefined ? '' : ` ${name}`}\n${commandGuide(menu, name)}`,
    )
  }
  const bound = isolatedCopiesOf(context)
  if (bound === undefined) return fail(NOT_SET_UP)
  const isRead = asked.command === 'status' || asked.command === 'show'
  const answer = await bound(asked).catch(
    () => ({ kind: isRead ? 'unavailable' : 'unknown' }) as const,
  )
  return answer.kind === 'done'
    ? succeed(`done ${NAME} ${asked.command}\n${JSON.stringify(answer.value)}`)
    : fail(failureOf(asked, answer))
}

const constructionSchema = z.strictObject({ resultMaxBytes: z.int().min(64) })
const utf8 = (value: string) => new TextEncoder().encode(value)
type Declared = Extract<ToolOperationParameters, { kind: 'declared' }>

const operationOf = (name: CopiesCommandName, maximum: number) =>
  defineToolOperation<CopiesArguments, string, null, ToolMessageContentBlock, Declared>({
    parameters: { kind: 'declared', value: copiesContract(name) },
    returns: text,
    author: {
      kind: 'ordinary',
      parameters: copiesParameterCodec(name),
      waits: [],
      executor: {
        async execute(asked, _environment, context) {
          const answer = await answerIsolatedCopies(asked, context)
          if ('failure' in answer) throw new ToolCallError(answer.failure)
          return answer.ok
        },
      },
      codec: {
        adoption: copiesAdoption,
        encode: (value: unknown) =>
          typeof value === 'string' ? succeed(utf8(value)) : fail({ reason: 'text-required' }),
        decode(bytes) {
          try {
            return succeed(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
          } catch {
            return fail({ reason: 'invalid-utf8' })
          }
        },
      },
      output: {
        adoption: copiesAdoption,
        check: ({ value }: { value: unknown }) =>
          typeof value === 'string' && utf8(value).byteLength <= maximum
            ? succeed(value)
            : fail({ reason: 'the result exceeds resultMaxBytes' }),
      },
      renderer: { render: (value: string) => succeed(value) },
      program: { kind: 'none' },
    },
  })

type CommandEntry = Readonly<{
  summary: string
  operation: ToolOperation<null, ToolMessageContentBlock>
  release: Readonly<{ gate: string }>
  program: ToolProgramAccess
  readOnly: boolean
}>

export function createIsolatedCopiesAuthor(
  construction: JsonValue,
): ReturnType<ToolImplementationModule<null, ToolMessageContentBlock>['createAuthor']> {
  const read = constructionSchema.safeParse(JSON.parse(writeJsonText(construction)))
  if (!read.success)
    return fail({ field: 'construction', reason: `${NAME} takes only resultMaxBytes, at least 64` })
  const commands: Record<string, CommandEntry> = {}
  for (const name of copiesCommandNames) {
    const operation = operationOf(name, read.data.resultMaxBytes)
    if ('failure' in operation)
      return fail({ field: 'commands', reason: JSON.stringify(operation.failure) })
    commands[name] = {
      summary: copiesSummaries[name],
      operation: operation.ok,
      release: { gate: GATE_OF[name] },
      program: { kind: 'closed' },
      readOnly: GATE_OF[name] === 'read',
    }
  }
  const author = defineCommandTool({
    gates: GATES,
    implementation: {
      description:
        'See and steer the copies of the workspace that you and the work you dispatched change files in: how far each is, put a landing off, take a landing out of the source again, put a copy back to an earlier step, discard it or bring it back.',
      backgroundAllowed: false,
      declarations: {
        adoption: copiesAdoption,
        environment: null,
        attachments: [],
        inputModalities: ['text'],
        outputModalities: ['text'],
        settings: null,
      },
    },
    encoding: ENCODING,
    guide,
    commands,
  })
  return 'failure' in author
    ? fail({ field: 'commands', reason: JSON.stringify(author.failure) })
    : author
}

export const isolatedCopiesToolModule: ToolImplementationModule<null, ToolMessageContentBlock> = {
  executor: describedAdoption({
    owner: OWNER,
    name: NAME,
    revision: '1',
    changes: 'Commands over an attached port; the session comes from the call; bounded text.',
  }),
  createAuthor: createIsolatedCopiesAuthor,
}
