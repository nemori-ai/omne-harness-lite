import { landingText, type Dispatch, type DispatchShown } from '@omne-harness/dispatch-contract'
import type { AgentTarget, BoundAgents, Reached, SessionLine } from './port.ts'
import type { AgentsCommandName, ArgumentsOf } from './protocol.ts'
import { fail } from '@omne-harness/operation-result'
import { given } from '@omne-harness/tool-contract/provider'
import { refusalOf } from './refusals.ts'
import { completed, reading, silent, takenBackNote, writing, type Answer } from './results.ts'

export type Reaching = Exclude<AgentsCommandName, 'help' | 'dispatch'>
export type Handler<K extends Reaching> = (
  reached: Reached,
  params: ArgumentsOf<K>['params'],
  bound: BoundAgents,
) => Promise<Answer>

const DELIVERIES = {
  pending: 'not delivered yet',
  result: 'delivered as the result of the dispatching call',
  input: 'delivered as an input to the dispatching session',
  undeliverable: 'not deliverable: the dispatching session is archived',
  'wait-closed': 'not delivered: the dispatching call had stopped waiting',
} as const

function deliveryOf({ delivery }: Dispatch): string | null {
  if (delivery === null) return null
  return DELIVERIES[delivery.kind === 'delivered' ? delivery.to : delivery.kind]
}

const STILL_LANDING = 'They are being taken into the source now.'
const UNREAD = 'How they stand to the source cannot be read now.'

function changesOf({ now }: DispatchShown): string | null {
  if (now === undefined) return null
  if (now.kind === 'unread') return UNREAD
  return now.kind === 'landing' ? STILL_LANDING : landingText(now)
}

function copiesOf(dispatch: DispatchShown) {
  const { isolation, state } = dispatch
  if (isolation === null) return {}
  const changes = changesOf(dispatch)
  return {
    ...(isolation.kept === null || state === 'reported' ? {} : { kept: isolation.kept }),
    ...(changes === null ? {} : { changes }),
    ...(isolation.without.length === 0
      ? {}
      : { without: isolation.without.map(({ name, reason }) => ({ name, reason })) }),
  }
}

/** One dispatch as it is read: only what it has is shown. */
function shown(dispatch: DispatchShown) {
  const { failure, stop, interrupted } = dispatch
  return {
    dispatch: dispatch.id,
    mode: dispatch.mode,
    agent: dispatch.agent,
    ...(dispatch.name === null ? {} : { name: dispatch.name }),
    session: dispatch.session,
    dispatcher: dispatch.dispatcher,
    state: dispatch.state,
    ...(dispatch.report === null ? {} : { report: dispatch.report }),
    ...(failure === null ? {} : { failure }),
    ...(stop === null ? {} : { stop }),
    ...(interrupted === null ? {} : { interrupted }),
    ...copiesOf(dispatch),
    delivery: deliveryOf(dispatch),
    expectation: dispatch.expectation,
  }
}

const WITHDRAWN =
  'The run of the session was asked to stop. That it stopped is confirmed later: see show. The session is not archived, and what it already did is not undone.'
const REPORTED =
  'The report is handed back. There is one report for this work: you can end your turn.'
const KEPT =
  'The report is kept. It is handed back once your changes are in the source, which is done as you end your turn. Until then a new report takes its place.'
const MODES = { master: ['spawn', 'delegate', 'handoff'], 'non-master': ['spawn', 'delegate'] }

/** One agent definition as `targets` shows it to the model. */
export function targetOf({ name, type, summary }: AgentTarget) {
  return { agent: name, type, summary, modes: MODES[type] }
}
const DEFAULT_PAGE = 20

const briefOf = ({ id, state, mode }: Dispatch) => ({ id, state, mode })

/** What a dispatch fixes of the session it created: enough for a row when the list starts from the registry. */
function rowOf(dispatch: Dispatch) {
  const handed = dispatch.mode === 'handoff'
  return {
    session: dispatch.session,
    relation: handed ? 'handed-off' : 'child',
    attendance: handed ? 'attended' : 'unattended',
    definition: dispatch.agent,
    dispatch: briefOf(dispatch),
  }
}

type ListParams = ArgumentsOf<'list'>['params']
type Row = ReturnType<typeof rowOf>

const kept = (row: Row, { relation, attendance, definition }: ListParams): boolean =>
  (relation === undefined || row.relation === relation) &&
  (attendance === undefined || row.attendance === attendance) &&
  (definition === undefined || row.definition === definition)

type State = NonNullable<ListParams['dispatch']>

const byState = ({ dispatching, context }: Reached, params: ListParams, state: State) =>
  reading(
    { command: 'list', params },
    () => dispatching.list(context, { by: { dispatcher: context.session }, states: [state] }),
    found => ({
      sessions: found.map(rowOf).filter(row => kept(row, params)),
      next: null,
      complete: true,
    }),
  )

const cursorRefused = (cursor: string | undefined) => ({
  at: 'cursor',
  got: cursor === undefined ? null : given(cursor),
  takes: 'the next of the last list, under the same filters; leave it out to start again',
})

const byDirectory: Handler<'list'> = async ({ dispatching, context }, params, bound) => {
  const page = await bound.sessions({
    relation: params.relation ?? null,
    attendance: params.attendance ?? null,
    definition: params.definition ?? null,
    archived: params.archived ?? false,
    cursor: params.cursor ?? null,
    limit: params.limit ?? DEFAULT_PAGE,
  })
  if ('failure' in page) {
    if (page.failure === 'unavailable') return silent('the list of sessions cannot be read now')
    if (page.failure === 'denied')
      return fail(refusalOf({ command: 'list', params }, 'not-permitted'))
    return fail({ kind: 'invalid', problems: [cursorRefused(params.cursor)] })
  }
  const { items, next, complete } = page.ok
  const lines = (states: ReadonlyMap<string, Dispatch>) => ({
    sessions: items.map((item: SessionLine) => {
      const dispatch = states.get(item.session)
      return { ...item, dispatch: dispatch === undefined ? null : briefOf(dispatch) }
    }),
    next,
    complete,
  })
  if (items.length === 0) return completed('list', lines(new Map()))
  const sessions = items.map(item => item.session) as unknown as Dispatch['session'][]
  return reading(
    { command: 'list', params },
    () => dispatching.list(context, { by: { sessions } }),
    found => lines(new Map(found.map(dispatch => [dispatch.session, dispatch]))),
  )
}

export const HANDLERS: { [K in Reaching]: Handler<K> } = {
  async targets(_reached, _params, bound) {
    const targets = await bound.targets().catch(() => undefined)
    if (targets === undefined) return silent('the agent definitions cannot be read now')
    return completed('targets', { targets: targets.map(targetOf) })
  },
  show: ({ dispatching, context }, params) =>
    reading({ command: 'show', params }, () => dispatching.show(context, params.dispatch), shown),
  withdraw: ({ dispatching, context }, params) =>
    writing(
      { command: 'withdraw', params },
      () => dispatching.withdraw(context, params.dispatch),
      (value, recalled) => ({
        dispatch: value.id,
        state: value.state,
        stop: value.stop,
        recalled,
        note: takenBackNote(value.stop, WITHDRAWN),
      }),
    ),
  report: ({ dispatching, context }, params) =>
    writing(
      { command: 'report', params },
      () => dispatching.report(context, params.text),
      (value, recalled) => {
        const note = value.state === 'started' ? KEPT : REPORTED
        return { dispatch: value.id, state: value.state, recalled, note }
      },
    ),
  message: ({ dispatching, context }, params, bound) =>
    writing(
      { command: 'message', params },
      () => dispatching.message(context, { ...params, id: params.id ?? bound.call }),
      value => ({ to: value.to }),
    ),
  list: (reached, params, bound) =>
    params.dispatch === undefined
      ? byDirectory(reached, params, bound)
      : byState(reached, params, params.dispatch),
}
