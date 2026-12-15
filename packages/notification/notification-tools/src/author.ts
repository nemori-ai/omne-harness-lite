import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import type { CommandTable, ToolGate } from '@omne-harness/tool-contract'
import { z } from 'zod'
import {
  commandGuide,
  defineCommandTool,
  defineToolOperation,
  describedAdoption,
  type ToolExecutionContext,
  type ToolImplementationModule,
  type ToolMessageContentBlock,
  type ToolOperation,
  type ToolOperationParameters,
} from '@omne-harness/tool-contract/provider'
import { HANDLERS, type Handler, type Reaching } from './commands.ts'
import { notificationsOf, type BoundNotifications, type Reached } from './port.ts'
import {
  notificationsAdoption,
  notificationsCommandNames,
  notificationsContract,
  notificationsParameterCodec,
  notificationsSummaries,
  tree,
  type NotificationsArguments,
  type NotificationsCommandName,
} from './protocol.ts'
import { describeSend, describeSubscribe } from './release.ts'
import { unavailable, type Answer } from './results.ts'

const NOTIFICATIONS_GATES: readonly ToolGate[] = [
  { id: 'read', title: '查看', default: 'auto' },
  { id: 'triage', title: '处理收件箱', default: 'auto' },
  { id: 'send', title: '发送', default: 'ask' },
  { id: 'subscribe', title: '订阅', default: 'auto' },
]
const NOTIFICATIONS_GATE_OF: Readonly<Record<NotificationsCommandName, string>> = {
  help: 'read',
  sent: 'read',
  inbox: 'read',
  read: 'read',
  sources: 'read',
  subscriptions: 'read',
  done: 'triage',
  dismiss: 'triage',
  restore: 'triage',
  snooze: 'triage',
  unsubscribe: 'triage',
  send: 'send',
  subscribe: 'subscribe',
  strategy: 'subscribe',
}

const ENCODING = 'wrapped' as const
/** A post is for the owner: it needs a person who attends the session. */
const SEND_CONDITIONS = ['person-present'] as const
const encoder = new TextEncoder()
const utf8 = (text: string) => encoder.encode(text)

const guide = [
  'You act as yourself: a post is from you, and inbox, read, done, dismiss, restore, snooze and subscriptions are about your own inbox. A post goes to the owner; other agents get it only if they subscribed to you.',
  'Give every post an id of your own. After a failure that says unknown, send the same command with the same id: a post that was accepted is recalled, not posted twice.',
  'A notification is named by its source and event, as inbox lists them. Done and dismiss both resolve it; restore takes either back.',
  'Subscribe sets one subscription: level off, weak or strong; scope all, one subject or a subject prefix; term standing, once or until an instant; filter narrows it to events whose attributes meet every condition, each attribute name to { equals: value } or { in: [values] }. See sources for the subject and the attributes each event type takes. Unsubscribe names the same scope and filter.',
  'Strategy decides when your notifications reach you as an input; nothing in your inbox is lost by it. Read it with show, change the params it returned, and give them back with set. The params of notification.tiered: strong (now, or a batch), batches (name, schedule, boundMs), assign (source, type, scope to a batch), quiet (weekdays, from, to, breakthrough), holdWhenBusy, rate, remind, debounceMs.',
  'A failure starts with its reason, then says what to do.',
].join('\n\n')

const returns = {
  kind: 'ordinary',
  value: {
    kind: 'encoded-value',
    codec: notificationsAdoption,
    value: {
      identity: {
        id: '@omne-harness/notification-tools/text',
        revision: '1',
        digest: describedAdoption({
          owner: '@omne-harness/notification-tools',
          name: 'text',
          revision: '1',
          schema: { type: 'string' },
        }).digest,
      },
      definition: {
        schema: tree({ type: 'string' }),
        vocabulary: notificationsAdoption,
        descriptions: [],
      },
    },
  },
  program: { kind: 'none' },
  body: {
    kind: 'text',
    codec: describedAdoption({
      owner: '@omne-harness/notification-tools',
      name: 'utf8-text-body',
      revision: '1',
      encoding: 'UTF-8',
    }),
  },
  offloading: { inline: { kind: 'system' }, retention: { kind: 'system' } },
} as const

const menu: CommandTable = {
  name: 'Notifications',
  encoding: ENCODING,
  guide,
  commands: notificationsCommandNames.map(name => ({
    name,
    summary: notificationsSummaries[name],
    parameters: { kind: 'declared', value: notificationsContract(name) },
    returns,
  })),
}

const UNREACHABLE = {
  unattached: 'the notification services are not attached to this call',
  unavailable: 'the notification services are not available now',
  forbidden: 'this call does not act as an agent of the tenant',
} as const

async function reach(
  command: NotificationsCommandName,
  execution: Pick<ToolExecutionContext, 'signal'>,
): Promise<Readonly<{ reached: Reached; bound: BoundNotifications }> | Answer> {
  const bound = notificationsOf(execution)
  if (bound === undefined) return unavailable(command, UNREACHABLE.unattached)
  const reached = await bound.reach()
  if ('unreachable' in reached) return unavailable(command, UNREACHABLE[reached.unreachable])
  return { reached, bound }
}

/** One call is one read or one write: what the domain answers is the answer. */
export async function answerNotifications(
  args: NotificationsArguments,
  execution: Pick<ToolExecutionContext, 'signal'>,
): Promise<Answer> {
  if (args.command === 'help')
    return succeed(
      `done Notifications help${args.params.name === undefined ? '' : ` ${args.params.name}`}\n${commandGuide(menu, args.params.name)}`,
    )
  const ready = await reach(args.command, execution)
  if (!('reached' in ready)) return ready
  const handler = HANDLERS[args.command] as Handler<Reaching>
  return handler(ready.reached, args.params, ready.bound)
}

/** A failed answer is thrown with its reason: the call fails with that reason as its result. */
export const notificationsExecutor = {
  async execute(args: NotificationsArguments, _environment: null, context: ToolExecutionContext) {
    const answer = await answerNotifications(args, context)
    if ('failure' in answer) throw new Error(answer.failure.reason)
    return answer.ok
  },
}

const constructionSchema = z.strictObject({ resultMaxBytes: z.int().min(64) })

const DESCRIBERS = { send: describeSend, subscribe: describeSubscribe } as const

type Operation = ToolOperation<null, ToolMessageContentBlock>

function operationOf(name: NotificationsCommandName, maximum: number) {
  return defineToolOperation<
    NotificationsArguments,
    string,
    null,
    ToolMessageContentBlock,
    Extract<ToolOperationParameters, { kind: 'declared' }>
  >({
    parameters: { kind: 'declared', value: notificationsContract(name) },
    returns,
    author: {
      kind: 'ordinary',
      parameters: notificationsParameterCodec(name),
      waits: [],
      executor: notificationsExecutor,
      codec: {
        adoption: notificationsAdoption,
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
        adoption: notificationsAdoption,
        check: ({ value }: { value: unknown }) =>
          typeof value === 'string' && utf8(value).byteLength <= maximum
            ? succeed(value)
            : fail({ reason: 'the Notifications result exceeds resultMaxBytes' }),
      },
      renderer: { render: (value: string) => succeed(value) },
      program: { kind: 'none' },
    },
    ...(name in DESCRIBERS ? { describeRelease: DESCRIBERS[name as keyof typeof DESCRIBERS] } : {}),
  })
}

export function createNotificationsAuthor(
  construction: JsonValue,
): ReturnType<ToolImplementationModule<null, ToolMessageContentBlock>['createAuthor']> {
  const read = constructionSchema.safeParse(JSON.parse(writeJsonText(construction)))
  if (!read.success)
    return fail({
      field: 'construction',
      reason: 'Notifications takes only resultMaxBytes, at least 64',
    })
  const operations: Record<
    string,
    {
      summary: string
      operation: Operation
      release: Readonly<{ gate: string }>
      conditions?: readonly string[]
      readOnly: boolean
    }
  > = {}
  for (const name of notificationsCommandNames) {
    const operation = operationOf(name, read.data.resultMaxBytes)
    if ('failure' in operation)
      return fail({ field: 'commands', reason: JSON.stringify(operation.failure) })
    operations[name] = {
      summary: notificationsSummaries[name],
      operation: operation.ok,
      release: { gate: NOTIFICATIONS_GATE_OF[name] },
      readOnly: NOTIFICATIONS_GATE_OF[name] === 'read',
      ...(name === 'send' ? { conditions: SEND_CONDITIONS } : {}),
    }
  }
  const author = defineCommandTool({
    gates: NOTIFICATIONS_GATES,
    implementation: {
      description:
        'Post asynchronous items to the owner notification inbox (distinct from ordinary conversation replies), triage your own inbox, and subscribe to tenant event sources.',
      backgroundAllowed: false,
      declarations: {
        adoption: notificationsAdoption,
        environment: null,
        attachments: [],
        inputModalities: ['text'],
        outputModalities: ['text'],
        settings: null,
      },
    },
    encoding: ENCODING,
    guide,
    commands: operations,
  })
  return 'failure' in author
    ? fail({ field: 'commands', reason: JSON.stringify(author.failure) })
    : author
}

export const notificationsToolModule: ToolImplementationModule<null, ToolMessageContentBlock> = {
  executor: describedAdoption({
    owner: '@omne-harness/notification-tools',
    name: 'Notifications',
    revision: '2',
    changes:
      'Commands over an attached notifications port; the emitter and the call reference come from the call; one call is one commit.',
  }),
  createAuthor: createNotificationsAuthor,
}
