import type {
  ScheduleChangeSubscriptionRequest,
  ScheduleCommand,
  ScheduleCommandResult,
  ScheduleCreateRequest,
  ScheduleDomainError,
  ScheduleInstant,
  ScheduleSessionDefaults,
  ScheduleSubscribeRequest,
  ScheduleView,
} from '@omne-harness/schedule-contract'
import type { ScheduleFaces } from './port.ts'
import { fail } from '@omne-harness/operation-result'
import { definitionOf, type SchedulesArguments } from './protocol.ts'
import { unreadFailure, type Unread } from './refusals.ts'
import { doneLine, refused, summaryOf, upcomingOf, type Answer } from './text.ts'

type Of<K extends SchedulesArguments['command']> = Extract<SchedulesArguments, { command: K }>
export type WriteArguments = Of<
  | 'create'
  | 'draft'
  | 'update'
  | 'revise'
  | 'replace'
  | 'promote'
  | 'pause'
  | 'resume'
  | 'stop'
  | 'discard'
  | 'subscribe'
>
export type ReadArguments = Of<'preview' | 'list' | 'show' | 'history' | 'recover' | 'features'>

const NO_FILTER = {
  agentRef: null,
  control: null,
  standing: null,
  createdBy: null,
  targetDeviceRef: null,
  calendarId: null,
  purpose: null,
} as const

type Meta = Readonly<{ operationKey: string }>
type WriteRequest = Readonly<
  | { create: ScheduleCreateRequest }
  | { execute: ScheduleCommand }
  | { subscribe: ScheduleSubscribeRequest }
  | { change: ScheduleChangeSubscriptionRequest }
  | { unread: Unread }
>

/** A subscription names its feature and takes the defaults for what it leaves out; a change names the schedule it made. */
function subscriptionRequestOf(args: Of<'subscribe'>, meta: Meta): WriteRequest {
  const { feature, schedule, revision, parameters } = args.params
  if (feature !== undefined)
    return {
      subscribe: {
        feature,
        parameters: parameters ?? {},
        meta: { ...meta, expectedRevision: null },
      },
    }
  return {
    change: {
      scheduleId: schedule!,
      parameters: parameters!,
      meta: { ...meta, expectedRevision: revision! },
    },
  }
}

function createRequestOf(
  args: Of<'create' | 'draft'>,
  meta: Meta,
  defaults: ScheduleSessionDefaults,
): WriteRequest {
  const read = definitionOf(args.params.definition, defaults)
  if (read.kind !== 'read') return { unread: read }
  return {
    create: {
      definition: read.definition,
      initial:
        args.command === 'create'
          ? { kind: 'active' }
          : { kind: 'draft', reason: args.params.reason },
      meta: { ...meta, expectedRevision: null },
    } as ScheduleCreateRequest,
  }
}

function changeOf(
  args: Exclude<WriteArguments, Of<'create' | 'draft' | 'subscribe'>>,
  defaults: ScheduleSessionDefaults,
): object {
  switch (args.command) {
    case 'update': {
      const { label, instruction } = args.params
      return {
        action: 'update',
        patch:
          instruction === undefined
            ? { kind: 'label', label }
            : { kind: 'executionText', instruction, label: null },
      }
    }
    case 'revise':
    case 'replace': {
      const read = definitionOf(args.params.definition, defaults)
      if (read.kind !== 'read') return { unread: read }
      const { reason } = args.params
      return args.command === 'revise'
        ? { action: 'reviseDraft', definition: read.definition, reason }
        : { action: 'replace', successor: read.definition, reason }
    }
    default:
      return { action: args.command, reason: args.params.reason ?? null }
  }
}

/** The domain request of one write. `defaults` is what the place of the call fills in for agent work a definition carries. */
export function writeRequestOf(
  args: WriteArguments,
  meta: Meta,
  defaults: ScheduleSessionDefaults,
): WriteRequest {
  if (args.command === 'create' || args.command === 'draft')
    return createRequestOf(args, meta, defaults)
  if (args.command === 'subscribe') return subscriptionRequestOf(args, meta)
  const change = changeOf(args, defaults)
  if ('unread' in change) return { unread: change.unread as Unread }
  return {
    execute: {
      scheduleId: args.params.schedule,
      meta: { ...meta, expectedRevision: args.params.revision },
      ...change,
    } as ScheduleCommand,
  }
}

export async function submit(
  faces: ScheduleFaces,
  request: Exclude<WriteRequest, { unread: Unread }>,
): Promise<ScheduleCommandResult<ScheduleView>> {
  if ('create' in request) return faces.commands.create(faces.context, request.create)
  if ('subscribe' in request) return faces.commands.subscribe(faces.context, request.subscribe)
  if ('change' in request) return faces.commands.changeSubscription(faces.context, request.change)
  return faces.commands.execute(faces.context, request.execute)
}

type Reader<K extends ReadArguments['command']> = (
  faces: ScheduleFaces,
  params: Of<K>['params'],
  now: ScheduleInstant,
) => Promise<Answer>

const preview: Reader<'preview'> = async ({ queries, context, defaults }, params, now) => {
  const { definition, schedule, count } = params
  const full =
    definition === undefined ? undefined : definitionOf(definition, await defaults(definition))
  if (full !== undefined && full.kind !== 'read') return fail(unreadFailure(full))
  const source =
    full === undefined
      ? { kind: 'schedule' as const, scheduleId: schedule! }
      : { kind: 'inline' as const, definition: full.definition }
  const answer = await queries.preview(context, { source, after: now, count: count ?? 5 })
  return answer.kind === 'error'
    ? refused({ tool: 'Schedules', command: 'preview', params }, answer.error)
    : doneLine('preview', {
        upcoming: answer.value.candidates.map(upcomingOf),
        complete: answer.value.complete,
      })
}

const list: Reader<'list'> = async ({ queries, context }, params) => {
  const answer = await queries.list(context, {
    ...NO_FILTER,
    control: params.state ?? null,
    cursor: (params.after ?? null) as never,
    limit: params.limit ?? 20,
  })
  return answer.kind === 'error'
    ? refused({ tool: 'Schedules', command: 'list', params }, answer.error)
    : doneLine('list', { items: answer.value.items.map(summaryOf), next: answer.value.nextCursor })
}

const show: Reader<'show'> = async ({ queries, context }, params) => {
  const answer = await queries.get(context, { scheduleId: params.schedule })
  return answer.kind === 'error'
    ? refused({ tool: 'Schedules', command: 'show', params }, answer.error)
    : doneLine('show', { ...summaryOf(answer.value), definition: answer.value.definition })
}

const history: Reader<'history'> = async ({ queries, context }, params) => {
  const answer = await queries.revisions(context, {
    scheduleId: params.schedule,
    cursor: null,
    limit: 50,
  })
  return answer.kind === 'error'
    ? refused({ tool: 'Schedules', command: 'history', params }, answer.error)
    : doneLine('history', {
        items: answer.value.items.map(item => ({
          revision: item.revision,
          action: item.action,
          actor: item.actor.kind,
          at: item.occurredAt,
          reason: item.reason,
        })),
      })
}

const SEND_AGAIN = 'the write did not happen; it can be sent again'
const said = ({ code, message }: ScheduleDomainError) => `${code}: ${message}`

/** The outcome of a write that answered unknown, by its operation; never sends it again. */
const recover: Reader<'recover'> = async ({ commands, context }, params) => {
  const answer = await commands.queryOperation(context, {
    kind: 'ref',
    operationRef: params.operation,
  })
  const called = { tool: 'Schedules', command: 'recover', params } as const
  if (answer.kind === 'error') return refused(called, answer.error)
  const view = answer.value
  if (view.kind === 'committed' || view.kind === 'noChange')
    return doneLine('recover', {
      ...summaryOf(view.result as ScheduleView),
      operation: params.operation,
    })
  if (view.kind === 'rejected')
    return doneLine('recover', { happened: false, refused: said(view.error) })
  if (view.kind === 'notCommitted')
    return doneLine('recover', { happened: false, next: SEND_AGAIN })
  return fail({
    kind: 'unknown',
    what: 'the write happened',
    look: `Schedules recover in a minute, with operation ${params.operation},`,
  })
}

/** The catalog as the point holds it now; one it cannot read is a refusal, never an empty list. */
const features: Reader<'features'> = async ({ queries, context }, params) => {
  const answer = await queries.features(context, {})
  return answer.kind === 'error'
    ? refused({ tool: 'Schedules', command: 'features', params }, answer.error)
    : doneLine('features', { items: answer.value.features })
}

const READERS: { [K in ReadArguments['command']]: Reader<K> } = {
  preview,
  list,
  show,
  history,
  recover,
  features,
}

/** A read answers with what the schedule services hold now; it never writes. */
export function read(faces: ScheduleFaces, args: ReadArguments, now: ScheduleInstant) {
  return (READERS[args.command] as Reader<typeof args.command>)(faces, args.params as never, now)
}
