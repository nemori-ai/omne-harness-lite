import type { CalendarAnswer, CalendarDomainError } from '@omne-harness/calendar-contract'
import type { JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import type { CommandTable } from '@omne-harness/tool-contract'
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
import { calendarOf } from './port.ts'
import {
  calendarAdoption,
  calendarCommands,
  calendarContract,
  calendarParameterCodec,
  tree,
  type CalendarArguments,
  type CalendarCommandName,
} from './protocol.ts'

const ENCODING = 'wrapped' as const
const textBody = {
  kind: 'text',
  codec: describedAdoption({
    owner: '@omne-harness/calendar-tools',
    name: 'utf8-text-body',
    revision: '1',
    encoding: 'UTF-8',
  }),
} as const
const stringSchema = describedAdoption({
  owner: '@omne-harness/calendar-tools',
  name: 'string-output',
  revision: '1',
  schema: { type: 'string' },
})
const returns = {
  kind: 'ordinary',
  value: {
    kind: 'encoded-value',
    codec: calendarAdoption,
    value: {
      identity: {
        id: stringSchema.name,
        revision: stringSchema.revision,
        digest: stringSchema.digest,
      },
      definition: {
        schema: tree({ type: 'string' }),
        vocabulary: calendarAdoption,
        descriptions: [],
      },
    },
  },
  program: { kind: 'none' },
  body: textBody,
  offloading: { inline: { kind: 'system' }, retention: { kind: 'system' } },
} as const

const guide =
  'Every date is YYYY-MM-DD in the user time zone. The calendar is the one the user set; you cannot choose another. A result names the calendar, its version and the dates it covers: tell the user which calendar the answer came from. A date the calendar does not cover has no answer: say so, do not guess. A calendar that cannot be read does not mean that there are no holidays.'
const menu: CommandTable = {
  name: 'Calendar',
  encoding: ENCODING,
  guide,
  commands: calendarCommands.map(command => ({
    name: command.name,
    summary: command.summary,
    parameters: { kind: 'declared', value: calendarContract(command.name) },
    returns,
  })),
}

const SET_ONE = 'ask the person to set a calendar in the settings'
const DENIED = {
  kind: 'denied',
  why: 'this session may not read the calendar of this user',
  change: null,
} as const

function refusalOf({ code, message, details }: CalendarDomainError): CallFailure {
  switch (code) {
    case 'coverage_insufficient':
      return {
        kind: 'closed',
        why: `the calendar covers ${String(details['coverageStart'])} to ${String(details['coverageEnd'])}, and this needs ${String(details['date'])}`,
        instead: 'say that the calendar does not reach so far; do not guess',
      }
    case 'unknown_calendar_version':
      return {
        kind: 'closed',
        why: 'the calendar the person set has no dates yet',
        instead: 'tell the person',
      }
    case 'missing_environment':
      return { kind: 'needs', why: 'the person has set no calendar', first: SET_ONE }
    case 'environment_incoherent':
      return {
        kind: 'needs',
        why: 'the calendar the person set does not fit their time zone',
        first: SET_ONE,
      }
    case 'forbidden':
    case 'unauthenticated':
    case 'not_found':
      return DENIED
    case 'search_limit':
      return {
        kind: 'closed',
        why: 'this spans more days than one answer looks through',
        instead: 'ask for a shorter span',
      }
    case 'invalid_input':
    case 'invalid_timezone':
      return {
        kind: 'fault',
        what: `the calendar does not take what this command let through (${code})`,
        effect: 'none',
      }
    default:
      return { kind: 'fault', what: `the calendar cannot be read now (${message})`, effect: 'none' }
  }
}

function answerText(command: CalendarCommandName, answer: CalendarAnswer): string {
  if (answer.kind === 'error') throw new ToolCallError(refusalOf(answer.error))
  const { calendarId, versionId, coverageStart, coverageEnd, result } = answer.value
  return `done Calendar ${command} calendar=${calendarId} version=${versionId} coverage=${coverageStart}..${coverageEnd}\n${JSON.stringify(result.value)}`
}

async function execute(
  command: CalendarCommandName,
  args: CalendarArguments,
  execution: ToolExecutionContext,
): Promise<string> {
  if (args.kind === 'help')
    return `done Calendar help${args.name === undefined ? '' : ` ${args.name}`}\n${commandGuide(menu, args.name)}`
  const calendar = calendarOf(execution)
  if (calendar === undefined)
    throw new ToolCallError({
      kind: 'closed',
      why: 'the calendar is not set up for this session',
      instead: 'go on without it, and tell the person',
    })
  return answerText(command, await calendar.answer(args.question))
}

const utf8 = (text: string) => new TextEncoder().encode(text)

function bounded(text: string, maximum: number): string {
  const { byteLength } = utf8(text)
  if (byteLength <= maximum) return text
  throw new ToolCallError({
    kind: 'closed',
    why: `the answer has ${String(byteLength)} bytes, and one result holds ${String(maximum)}`,
    instead: 'ask for fewer days',
  })
}

function resultMaxBytesOf(construction: JsonValue): number | undefined {
  if (construction.kind !== 'object' || construction.entries.length !== 1) return undefined
  const [entry] = construction.entries
  if (entry?.key !== 'resultMaxBytes' || entry.value.kind !== 'number') return undefined
  const value = Number(entry.value.lexeme)
  return Number.isSafeInteger(value) && value >= 16 ? value : undefined
}

function operationOf(name: CalendarCommandName, maximum: number) {
  return defineToolOperation<
    CalendarArguments,
    string,
    null,
    ToolMessageContentBlock,
    Extract<ToolOperationParameters, { kind: 'declared' }>
  >({
    parameters: { kind: 'declared', value: calendarContract(name) },
    returns,
    author: {
      kind: 'ordinary',
      parameters: calendarParameterCodec(name),
      waits: [],
      executor: {
        async execute(args, _environment, execution) {
          return bounded(await execute(name, args, execution), maximum)
        },
      },
      codec: {
        adoption: calendarAdoption,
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
        adoption: calendarAdoption,
        check: ({ value }: { value: unknown }) =>
          typeof value === 'string' && utf8(value).byteLength <= maximum
            ? succeed(value)
            : fail({ reason: 'bounded-text-required' }),
      },
      renderer: { render: (value: string) => succeed(value) },
      program: { kind: 'none' },
    },
  })
}

export function createCalendarAuthor(
  construction: JsonValue,
): ReturnType<ToolImplementationModule<null, ToolMessageContentBlock>['createAuthor']> {
  const maximum = resultMaxBytesOf(construction)
  if (maximum === undefined)
    return fail({
      field: 'construction',
      reason: 'Calendar takes only resultMaxBytes, at least 16',
    })
  const operations: Record<
    string,
    { summary: string; operation: ToolOperation<null, ToolMessageContentBlock>; readOnly: boolean }
  > = {}
  for (const command of calendarCommands) {
    const operation = operationOf(command.name, maximum)
    if ('failure' in operation)
      return fail({ field: 'commands', reason: JSON.stringify(operation.failure) })
    operations[command.name] = {
      summary: command.summary,
      operation: operation.ok,
      readOnly: true,
    }
  }
  const author = defineCommandTool({
    implementation: {
      description:
        'Answer date questions on the calendar the user set: working days, holidays, counts and shifts. Each answer names the calendar and its version.',
      backgroundAllowed: false,
      declarations: {
        adoption: calendarAdoption,
        environment: null,
        attachments: [],
        inputModalities: ['text'],
        outputModalities: ['text'],
        settings: null,
      },
    },
    encoding: ENCODING,
    guide,
    gates: [{ id: 'invoke', title: '日历计算', default: 'auto' }],
    commands: operations,
  })
  return 'failure' in author
    ? fail({ field: 'commands', reason: JSON.stringify(author.failure) })
    : author
}

export const calendarToolModule: ToolImplementationModule<null, ToolMessageContentBlock> = {
  executor: describedAdoption({
    owner: '@omne-harness/calendar-tools',
    name: 'Calendar',
    revision: '2',
    changes: 'help and five date questions over an attached calendar port; bounded text.',
  }),
  createAuthor: createCalendarAuthor,
}
