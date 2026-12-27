import {
  dispatchIdSchema,
  stateSchema as dispatchStateSchema,
  type DispatchId,
  type dispatchRequestSchema,
} from '@omne-harness/dispatch-contract'
import {
  dispatchReportWait,
  reportWaitRequest,
  type ReportWaitResponse,
} from '@omne-harness/dispatch-tool'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  describedAdoption,
  type CheckpointedToolExecutor,
  type ToolSegmentContext,
} from '@omne-harness/tool-contract/provider'
import { z } from 'zod'
import { agentsOf } from './port.ts'
import type { AgentsArguments } from './protocol.ts'
import { refusalOf, subjectOf, type CommandRef } from './refusals.ts'
import { SERVICES_SILENT, completed, reachFrom, silent, unsettled } from './results.ts'

/** What the call ends with when its wait is closed before the outcome came. */
export const DISPATCH_CLOSED_RESULT =
  'The dispatch is still in progress: this call stopped waiting, the dispatched work did not stop. Its report will come to this session later as a reminder. Read it with the command show, or take it back with withdraw.'

const STATE_MAX_BYTES = 256
const stateSchema = z.strictObject({ dispatch: dispatchIdSchema })
const stateAdoption = describedAdoption({
  owner: '@omne-harness/dispatch-tools',
  name: 'dispatch-state',
  revision: '1',
  changes: 'The dispatch a suspended dispatch call waits for.',
})
const responseSchema = z.strictObject({
  dispatch: dispatchIdSchema,
  state: dispatchStateSchema,
  session: z.string(),
  report: z
    .strictObject({
      text: z.string(),
      origin: z.enum(['report', 'final-reply']),
      truncated: z.boolean(),
    })
    .nullable(),
  failure: z.strictObject({ cause: z.string(), detail: z.string() }).nullable(),
  expectation: z.string().nullable(),
  shaped: z.boolean(),
  stop: z.string().nullable(),
  interrupted: z
    .strictObject({ by: z.string(), done: z.array(z.string()), stopped: z.array(z.string()) })
    .nullable(),
  copies: z
    .strictObject({
      changes: z.string().nullable(),
      without: z.array(z.strictObject({ name: z.string(), reason: z.string() })),
    })
    .nullable(),
}) satisfies z.ZodType<ReportWaitResponse>

const STOPPED_BY: Readonly<Record<string, string>> = {
  dispatcher: 'the session that started it',
  'call-stopped': 'a stop of the call that started it',
  'dispatcher-archived': 'the archive of the session that started it',
  carrier: 'a cancel in its own session',
}
const listed = (nodes: readonly string[]) => (nodes.length === 0 ? 'none' : nodes.join(', '))

type Ended = z.output<typeof responseSchema>

const interruptedText = (
  { dispatch, session }: Ended,
  { by, done, stopped }: NonNullable<Ended['interrupted']>,
): string =>
  `the workflow ${dispatch} was interrupted by ${STOPPED_BY[by] ?? by}. Nodes that finished: ${listed(done)}. Nodes stopped: ${listed(stopped)}. Its session ${session} still exists.`

const GO_ON =
  'Have it go on with Agents message to that session: its copy is kept, and its changes come in when it is done.'

/** Without it there is no session to read. */
const NEVER_MADE: Readonly<Record<string, string>> = {
  'session-not-created': 'session could not be made',
  'copies-not-laid': 'copy could not be laid',
}

function unreportedText({ dispatch, session, state, failure, copies }: Ended): string {
  const missing = failure === null ? undefined : NEVER_MADE[failure.cause]
  if (failure !== null && missing !== undefined)
    return `the dispatch ${dispatch} never started, because its ${missing}: ${failure.detail}. Nothing of the work was done.`
  const end = failure === null ? state : `${failure.cause}: ${failure.detail}`
  const changes = copies?.changes ?? null
  const next =
    state === 'withdrawn'
      ? ' It was taken back: do not dispatch it again unless you are asked to.'
      : ' Read there what was done before you dispatch the work again.'
  const goesOn = state !== 'withdrawn' && changes !== null
  const kept = changes === null ? '' : `\n\n${changes}${goesOn ? `\n${GO_ON}` : ''}`
  return `the dispatch ${dispatch} ended without a report: ${end}. What it did until then stands, and its session ${session} still exists.${goesOn ? '' : next}${kept}`
}

/** What was taken back before its session was known to be there. */
function unstartedText({ dispatch, stop }: Ended): string | null {
  const taken = `the dispatch ${dispatch} was taken back`
  if (stop === 'not-needed')
    return `${taken} before its session was made. Nothing of the work was done.`
  if (stop === 'start-not-known')
    return `${taken}, and it is not known whether its session was made before: asked for ten minutes, it could not be told. It is asked further, and the session is stopped if it is there. Do not take it that nothing was done: read how it stands with Agents show of ${dispatch}.`
  return null
}

const NOTES_WHILE_OPEN: Partial<Readonly<Record<Ended['state'], string>>> = {
  accepted:
    'Asked for ten minutes, it could not be told whether the session of this work was made. It is asked further, and the work goes on once it is made: do not dispatch it again. Its report or its failure then comes to this session as a reminder. Read how it stands with Agents show, or take it back with Agents withdraw.',
  started:
    'The session of this work is made, and it goes on there: do not dispatch it again. Its report or its failure comes to this session as a reminder.',
}

const encoder = new TextEncoder()
const ORIGINS = {
  report: 'what the dispatched agent handed back',
  'final-reply': 'the last reply of the run: the agent handed back no report',
} as const
const CUT =
  'The report is longer than a result carries and was cut here. Read all of it with the command show.'
const HANDED =
  'The work is now in that session, which a person attends. There is no report and it cannot be withdrawn.'

function stateOf(checkpoint: Uint8Array): DispatchId | undefined {
  try {
    const text = new TextDecoder().decode(checkpoint)
    return stateSchema.parse(JSON.parse(text)).dispatch
  } catch {
    return undefined
  }
}

function copiesOf({ copies }: Ended) {
  if (copies === null) return {}
  const { changes, without } = copies
  return {
    ...(changes === null ? {} : { changes }),
    ...(without.length === 0 ? {} : { without }),
  }
}

/** The outcome of a dispatch as the result of the call that made it. A dispatch without a report fails the call. */
function resultOf(command: CommandRef, outcome: Ended) {
  const { dispatch, session, state, report, interrupted } = outcome
  if (state === 'handed-off') return completed(command, { dispatch, session, state, note: HANDED })
  const open = NOTES_WHILE_OPEN[state]
  if (open !== undefined) return completed(command, { dispatch, session, state, note: open })
  if (state === 'reported' && report !== null)
    return completed(command, {
      dispatch,
      session,
      state,
      report: report.text,
      reportIs: ORIGINS[report.origin],
      ...(report.truncated ? { truncated: CUT } : {}),
      ...(outcome.shaped && !report.truncated ? { value: JSON.parse(report.text) as unknown } : {}),
      ...copiesOf(outcome),
      expectation: outcome.expectation,
    })
  const end =
    unstartedText(outcome) ??
    (interrupted === null ? unreportedText(outcome) : interruptedText(outcome, interrupted))
  return fail({ kind: 'reported' as const, text: `${subjectOf(command)}: ${end}` })
}

type Args = Extract<AgentsArguments, { command: 'dispatch' }>
type Request = z.input<typeof dispatchRequestSchema>

/** A command that dispatches: what it asks for from its arguments, and what its call ends with when the wait is closed. */
type Asking<A> = Readonly<{
  command: 'dispatch' | 'DynamicWorkflow.run'
  closed: string
  request(args: A, call: string): Request
}>

/** A command that dispatches runs in two segments: it asks for the dispatch and suspends, then turns the outcome into its result. */
export function dispatchingExecutor<A extends Readonly<{ params: object }>>(
  asking: Asking<A>,
): CheckpointedToolExecutor<A, string, null> {
  const { command } = asking
  return {
    checkpoint: {
      schema: {
        id: '@omne-harness/dispatch-tools/dispatch-state',
        revision: '1',
        digest: stateAdoption.digest,
      },
      codec: stateAdoption,
      maxBytes: STATE_MAX_BYTES,
    },
    async initial(args, _environment, context: ToolSegmentContext) {
      const ready = await reachFrom(agentsOf(context))
      if (!('reached' in ready)) return ready
      const { reached, bound } = ready
      const asked = await reached.dispatching
        .dispatch(reached.context, asking.request(args, bound.call))
        .catch(() => ({ kind: 'unknown' }) as const)
      const called = { command, params: args.params }
      if (asked.kind === 'refused') return fail(refusalOf(called, asked.reason, asked.detail))
      if (asked.kind === 'unknown') return unsettled(called)
      if (asked.kind !== 'done') return silent(SERVICES_SILENT)
      const { id } = asked.value
      return succeed({
        kind: 'suspended',
        state: encoder.encode(JSON.stringify({ dispatch: id })),
        closedResult: asking.closed,
        wait: {
          kind: 'ask',
          key: 'report',
          contract: dispatchReportWait,
          request: reportWaitRequest(id),
        },
      })
    },
    async resume({ checkpoint, response }) {
      const waited = stateOf(checkpoint)
      if (waited === undefined)
        return fail({
          kind: 'ungiven',
          why: 'what this call kept of its dispatch cannot be read',
          read: 'Agents list',
        })
      const outcome =
        response.kind === 'answer' ? responseSchema.safeParse(response.value) : undefined
      if (outcome?.success !== true || outcome.data.dispatch !== waited)
        return fail({
          kind: 'ungiven',
          why: 'what came back is not the outcome of its dispatch',
          read: `Agents show of ${waited}`,
        })
      const result = resultOf(command, outcome.data)
      return 'failure' in result ? result : succeed({ kind: 'completed', value: result.ok })
    },
  }
}

export const dispatchExecutor = dispatchingExecutor<Args>({
  command: 'dispatch',
  closed: DISPATCH_CLOSED_RESULT,
  request({ params }, call) {
    const { mode, agent, instruction, expectation, loop, shape, model, effort } = params
    const { name, isolated, allow } = params
    return {
      mode,
      ...(agent === undefined ? {} : { agent }),
      instruction,
      expectation: expectation ?? null,
      shape: shape ?? null,
      call,
      ...(loop === undefined ? {} : { loop }),
      ...(model === undefined ? {} : { model }),
      ...(effort === undefined ? {} : { effort }),
      ...(name === undefined ? {} : { name }),
      ...(isolated === undefined ? {} : { isolated }),
      ...(allow === undefined ? {} : { allow }),
    }
  },
})
