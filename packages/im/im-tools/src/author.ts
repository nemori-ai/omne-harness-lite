import { hitlBackgroundWait } from '@omne-harness/human-intervention-tool'
import type { ImOutcome } from '@omne-harness/im-contract'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { CommandTable, ToolCommandRelease, ToolGate } from '@omne-harness/tool-contract'
import {
  commandGuide,
  defineCommandTool,
  defineToolOperation,
  describedAdoption,
  ToolCallError,
  type CallFailure,
  type ToolExecutionContext,
  type ToolImplementationModule,
  type ToolMessageContentBlock,
  type ToolOperation,
  type ToolOperationParameters,
} from '@omne-harness/tool-contract/provider'
import { z } from 'zod'
import { askingExecutor } from './asking.ts'
import type { Reached } from './port.ts'
import { describeLook, lookedUpText, lookTarget } from './looking.ts'
import { AWAY, reach } from './reaching.ts'
import {
  imAdoption,
  imCommandNames,
  imContract,
  imParameterCodec,
  OWNER,
  tree,
  type ArgumentsOf,
  type ImArguments,
  type ImCommandName,
} from './protocol.ts'
import { notGiven, refusalOf } from './refusals.ts'
import {
  describeGive,
  describeMessage,
  IM_MESSAGE_KIND,
  imMessageSchema,
  messageTarget,
  TITLES,
} from './release.ts'
import {
  foundText,
  givenText,
  imDescription,
  imSummaries,
  mineText,
  readText,
  sentText,
} from './words.ts'

/** Speaking first, and answering without showing it, may be let through for one person or one group. Going on never is: a colleague could otherwise draw out one sentence after another. */
export const IM_GATES: readonly ToolGate[] = [
  { id: 'start', title: '替你开口', default: 'ask', targeted: true, outside: true },
  { id: 'follow', title: '接着回', default: 'ask', ceiling: 'ask', outside: true },
  { id: 'reply', title: '自己回', default: 'ask', targeted: true },
  { id: 'draft', title: '起草', default: 'ask', ceiling: 'ask', outside: true },
  { id: 'give', title: '交结果', default: 'ask', ceiling: 'ask', outside: true },
  { id: 'check', title: '替同事查', default: 'ask', targeted: true },
  { id: 'look', title: '看 IM', default: 'auto' },
]
const detail = { kind: IM_MESSAGE_KIND, schema: imMessageSchema }
const RELEASE: Readonly<Record<ImCommandName, ToolCommandRelease>> = {
  help: { gate: 'look' },
  people: { gate: 'look' },
  read: { gate: 'look' },
  send: { gate: 'start', target: true, detail },
  follow: { gate: 'follow', detail },
  reply: { gate: 'reply', target: true, detail },
  propose: { gate: 'draft', detail },
  look: { gate: 'check', target: true },
  give: { gate: 'give', detail },
  ask: { gate: null },
  done: { gate: null },
}
/** A conversation that answers colleagues in the name of the person has commands of its own, and none of those that reach anybody else. */
const CONDITIONS: Partial<Readonly<Record<ImCommandName, readonly string[]>>> = {
  people: ['im-not-answering'],
  send: ['im-not-answering', 'im-not-working'],
  follow: ['im-asked'],
  reply: ['im-answering', 'im-may-reply'],
  propose: ['im-answering'],
  look: ['im-answering'],
  ask: ['im-answering'],
  give: ['im-working'],
}
const PAGE = 30
/** How long the answer is waited for in front of the conversation before the question goes to the background. */
const ANSWER_IN_FRONT_MS = 3_000
const ENCODING = 'wrapped' as const
const encoder = new TextEncoder()
const adopted = (name: string, extra: object) =>
  describedAdoption({ owner: OWNER, name, revision: '1', ...extra })

const returns = {
  kind: 'ordinary',
  value: {
    kind: 'encoded-value',
    codec: imAdoption,
    value: {
      identity: {
        id: `${OWNER}/text`,
        revision: '1',
        digest: adopted('text', { schema: { type: 'string' } }).digest,
      },
      definition: {
        schema: tree({ type: 'string' }),
        vocabulary: imAdoption,
        descriptions: [],
      },
    },
  },
  program: { kind: 'none' },
  body: { kind: 'text', codec: adopted('utf8-text-body', { encoding: 'UTF-8' }) },
  offloading: { inline: { kind: 'system' }, retention: { kind: 'system' } },
} as const

const menu: CommandTable = {
  name: 'IM',
  encoding: ENCODING,
  guide: imDescription,
  commands: imCommandNames.map(name => ({
    name,
    summary: imSummaries[name],
    parameters: { kind: 'declared', value: imContract(name) },
    returns,
  })),
}

type Answer = Outcome<string, CallFailure>
/** Another call is another message: sent again, it would be there twice. */
const NOT_KNOWN: CallFailure = {
  kind: 'unknown',
  what: 'the message was sent',
  look: 'IM read',
}

const NOT_KNOWN_GIVEN: CallFailure = {
  kind: 'unknown',
  what: 'it was handed over',
  look: null,
}

async function run(
  { im, tenant, session, call }: Reached,
  args: Exclude<ImArguments, ArgumentsOf<'help' | 'ask'>>,
): Promise<Answer> {
  const answered = <T>(
    outcome: ImOutcome<T>,
    text: (value: T) => string,
    refusal = refusalOf,
  ): Answer => {
    if (outcome.kind === 'done') return succeed(`done IM ${args.command}\n${text(outcome.value)}`)
    return fail(outcome.kind === 'refused' ? refusal(outcome.reason, session) : AWAY)
  }
  const said = { id: call, session }
  const lost = () => null
  switch (args.command) {
    case 'people':
      return answered(await im.people(tenant, args.params, session), foundText)
    case 'send': {
      const { to: target, text } = args.params
      const sent = await im.send(tenant, { ...said, text, target }).catch(lost)
      return sent === null ? fail(NOT_KNOWN) : answered(sent, sentText)
    }
    case 'follow': {
      const sent = await im.follow(tenant, { ...said, ...args.params }).catch(lost)
      return sent === null ? fail(NOT_KNOWN) : answered(sent, sentText)
    }
    case 'reply':
    case 'propose': {
      const isShown = args.command === 'propose'
      const sent = await im.answer(tenant, { ...said, ...args.params, isShown }).catch(lost)
      return sent === null ? fail(NOT_KNOWN) : answered(sent, sentText)
    }
    case 'look': {
      const { what, with: given = {} } = args.params
      return answered(await im.look(tenant, { session, what, given }), lookedUpText)
    }
    case 'give': {
      const { text, files = [] } = args.params
      const given = await im.give(tenant, { ...said, text, files }).catch(lost)
      return given === null ? fail(NOT_KNOWN_GIVEN) : answered(given, givenText, notGiven)
    }
    case 'read': {
      const { exchange, before = null } = args.params
      return exchange === undefined
        ? answered(await im.mine(tenant, session), mineText)
        : answered(await im.read(tenant, exchange, { before, limit: PAGE, by: session }), readText)
    }
    case 'done':
      return answered(
        await im.finish(tenant, args.params.exchange, session),
        ({ id }) => `exchange ${id} is over`,
      )
  }
}

const executor = {
  async execute(args: ImArguments, _environment: null, context: ToolExecutionContext) {
    if (args.command === 'help') return `done IM help\n${commandGuide(menu, args.params.name)}`
    if (args.command === 'ask') throw new Error('ask runs through its checkpoint executor')
    const reached = await reach(context)
    const answer =
      'failure' in reached ? reached : await run(reached.ok, args).catch(() => fail(AWAY))
    if ('failure' in answer) throw new ToolCallError(answer.failure)
    return answer.ok
  },
}

/** What the person reads of a call before it runs, and what always allowing it is said of. */
function releasedBy(name: ImCommandName) {
  if (name === 'look') return { describeRelease: describeLook, releaseTarget: lookTarget }
  return {
    ...(name === 'give' ? { describeRelease: describeGive } : {}),
    ...(name in TITLES ? { describeRelease: describeMessage } : {}),
    ...(name === 'send' || name === 'reply' ? { releaseTarget: messageTarget } : {}),
  }
}

const constructionSchema = z.strictObject({ resultMaxBytes: z.int().min(64) })

function operationOf(name: ImCommandName, maximum: number) {
  return defineToolOperation<
    ImArguments,
    string,
    null,
    ToolMessageContentBlock,
    Extract<ToolOperationParameters, { kind: 'declared' }>
  >({
    parameters: { kind: 'declared', value: imContract(name) },
    returns,
    ...releasedBy(name),
    author: {
      kind: 'ordinary',
      parameters: imParameterCodec(name),
      waits: name === 'ask' ? [hitlBackgroundWait] : [],
      executor: (name === 'ask' ? askingExecutor : executor) as typeof executor,
      codec: {
        adoption: imAdoption,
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
        adoption: imAdoption,
        check: ({ value }: { value: unknown }) =>
          typeof value === 'string' && encoder.encode(value).byteLength <= maximum
            ? succeed(value)
            : fail({ reason: 'the IM result exceeds resultMaxBytes' }),
      },
      renderer: { render: (value: string) => succeed(value) },
      program: { kind: 'none' },
    },
  })
}

type Commands = Parameters<typeof defineCommandTool<null, ToolMessageContentBlock>>[0]['commands']

export function createImAuthor(
  construction: JsonValue,
): ReturnType<ToolImplementationModule<null, ToolMessageContentBlock>['createAuthor']> {
  const read = constructionSchema.safeParse(JSON.parse(writeJsonText(construction)))
  if (!read.success) return fail({ field: 'construction', reason: 'IM takes resultMaxBytes' })
  const operations: Record<string, Commands[string]> = {}
  for (const name of imCommandNames) {
    const operation = operationOf(name, read.data.resultMaxBytes)
    if ('failure' in operation)
      return fail({ field: 'commands', reason: JSON.stringify(operation.failure) })
    operations[name] = {
      summary: imSummaries[name],
      operation: operation.ok as ToolOperation<null, ToolMessageContentBlock>,
      release: RELEASE[name],
      readOnly: 'gate' in RELEASE[name] && RELEASE[name].gate === 'look',
      ...(name === 'ask' ? { background: { unless: [], afterMs: ANSWER_IN_FRONT_MS } } : {}),
      ...(CONDITIONS[name] === undefined ? {} : { conditions: CONDITIONS[name] }),
    }
  }
  const author = defineCommandTool({
    gates: IM_GATES,
    implementation: {
      description: imDescription,
      backgroundAllowed: true,
      declarations: {
        adoption: imAdoption,
        environment: null,
        attachments: [],
        inputModalities: ['text'],
        outputModalities: ['text'],
        settings: null,
      },
    },
    encoding: ENCODING,
    guide: imDescription,
    commands: operations,
  })
  return 'failure' in author
    ? fail({ field: 'commands', reason: JSON.stringify(author.failure) })
    : author
}

export const imToolModule: ToolImplementationModule<null, ToolMessageContentBlock> = {
  executor: adopted('IM', { changes: 'Commands over an attached port.' }),
  createAuthor: createImAuthor,
}
