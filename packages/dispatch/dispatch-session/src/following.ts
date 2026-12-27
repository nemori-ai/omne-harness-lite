import type {
  CancelAnswer,
  DispatchSessions,
  InputFate,
  PortRead,
  Started,
} from '@omne-harness/dispatch'
import type { TenantId } from '@omne-harness/dispatch-contract'
import type { TenantId as LegalTenant } from '@omne-harness/legal-identity'
import {
  standsOf,
  type InputFate as SessionInputFate,
  type RunId,
  type RunState,
  type RunTerminal,
  type SessionId,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import type { SessionCalls } from './ports.ts'
import {
  REPLY_KINDS,
  STANDING_KINDS,
  failedDetail,
  latestEndOf,
  settledNodesOf,
  type RunEnd,
} from './reply.ts'
import { cancelOperationOf, identitiesOf, legalTenantOf } from './sources.ts'
import { UNAVAILABLE, called, hasBegun, read, sessionId } from './support.ts'

const FAILED: InputFate = Object.freeze({ kind: 'failed', detail: 'the run failed' })
const CANCELLED: InputFate = Object.freeze({ kind: 'cancelled', detail: 'the run was cancelled' })

type Start = 'absent' | 'unknown' | Readonly<{ legal: LegalTenant; fate: SessionInputFate }>

const STOPPED: CancelAnswer = Object.freeze({ kind: 'stopped', nodes: { done: [], stopped: [] } })

type Standing =
  | Readonly<{ at: 'waiting' }>
  | Readonly<{ at: 'going'; run: RunId }>
  | Readonly<{ at: 'over'; run: RunId | null }>

const WAITING: Standing = Object.freeze({ at: 'waiting' })
const OVER: Standing = Object.freeze({ at: 'over', run: null })

function standingOf(fate: SessionInputFate): Standing {
  switch (fate.kind) {
    case 'pending':
      return WAITING
    case 'refused':
      return OVER
    case 'settled':
      return { at: 'over', run: fate.run }
    case 'taken':
      return { at: 'going', run: fate.run }
    case 'answered':
      return { at: fate.terminal === 'active' ? 'going' : 'over', run: fate.run }
  }
}

const AFTER: { readonly [O in RunTerminal['outcome']]: 'going' | 'over' } = {
  completed: 'over',
  failed: 'over',
  cancelled: 'over',
  'handed-off': 'going',
}

function standingOfRun(run: RunState): Standing {
  switch (run.kind) {
    case 'none':
      return WAITING
    case 'active':
      return { at: 'going', run: run.run }
    case 'terminal':
      return { at: AFTER[run.terminal.outcome], run: run.terminal.run }
  }
}
const REQUESTED: CancelAnswer = Object.freeze({ kind: 'requested' })
const UNKNOWN: CancelAnswer = Object.freeze({ kind: 'unknown' })

function endedBy({ outcome, reason, node, reply }: RunEnd, located: boolean): InputFate {
  switch (outcome) {
    case 'completed':
      return { kind: 'ended', reply }
    case 'failed':
      return { kind: 'failed', detail: failedDetail(reason, located ? node : null) }
    case 'cancelled':
      return CANCELLED
    case 'handed-off':
      return { kind: 'running' }
  }
}

const failedOr = (end: PortRead<RunEnd>, otherwise: InputFate): PortRead<InputFate> => {
  if (end.kind !== 'read') return UNAVAILABLE
  const ended = endedBy(end.value, false)
  return read(ended.kind === 'failed' ? ended : otherwise)
}

/** The fate of the starting input: absent for no such input or tenant, unknown when it cannot be read now. */
export async function startOf(
  calls: SessionCalls,
  tenant: TenantId,
  dispatch: Started,
): Promise<Start> {
  const legal = legalTenantOf(tenant)
  if (legal === undefined) return 'absent'
  const answer = await called(() =>
    calls.fate({
      tenant: legal,
      session: sessionId(dispatch.session),
      input: identitiesOf(legal, 'instruction', dispatch.id).input,
    }),
  )
  if (answer === 'unknown') return 'unknown'
  if ('ok' in answer) return { legal, fate: answer.ok }
  return answer.failure.kind === 'denied' ? 'absent' : 'unknown'
}

async function runOf(
  calls: SessionCalls,
  legal: LegalTenant,
  session: SessionId,
  isRun: (work: WorkSnapshot) => boolean = () => true,
): Promise<PortRead<Standing | null>> {
  const work = await calls.work({ tenant: legal, session }).catch(() => UNAVAILABLE)
  if (work.kind !== 'read') return UNAVAILABLE
  return read(work.value === null || !isRun(work.value) ? null : standingOfRun(work.value.run))
}

const settled = async (
  calls: SessionCalls,
  legal: LegalTenant,
  session: SessionId,
  run: string,
) => {
  const nodes = await settledNodesOf(
    (cursor, pageBytes) =>
      calls.history({ tenant: legal, session, kinds: STANDING_KINDS, cursor, pageBytes }),
    run,
  )
  if (nodes.kind !== 'read') return UNKNOWN
  return nodes.value === null ? REQUESTED : { kind: 'stopped' as const, nodes: nodes.value }
}

const laterRun = async (
  calls: SessionCalls,
  legal: LegalTenant,
  session: SessionId,
): Promise<RunId | null | undefined> => {
  const work = await calls.work({ tenant: legal, session }).catch(() => UNAVAILABLE)
  if (work.kind !== 'read') return undefined
  return work.value?.run.kind === 'active' ? work.value.run.run : null
}

/** The starting input of a dispatched session: where it is, and the stop of its run. */
export function createFollowing(
  calls: SessionCalls,
): Pick<DispatchSessions, 'startFate' | 'cancelStart'> {
  const latestEnd = (legal: LegalTenant, session: SessionId): Promise<PortRead<RunEnd>> =>
    latestEndOf((cursor, pageBytes) =>
      calls.history({ tenant: legal, session, kinds: REPLY_KINDS, cursor, pageBytes }),
    )

  const byLatestEnd = async (
    legal: LegalTenant,
    session: SessionId,
    located: boolean,
  ): Promise<PortRead<InputFate>> => {
    const end = await latestEnd(legal, session)
    return end.kind === 'read' ? read(endedBy(end.value, located)) : UNAVAILABLE
  }

  /** What a session came to once nothing moves it by itself; until then its work goes on. */
  const onceAtRest = async (
    legal: LegalTenant,
    session: SessionId,
    came: () => Promise<PortRead<InputFate>>,
  ): Promise<PortRead<InputFate>> => {
    const work = await calls.work({ tenant: legal, session }).catch(() => UNAVAILABLE)
    if (work.kind !== 'read') return UNAVAILABLE
    if (work.value === null) return read({ kind: 'absent' })
    const stands = standsOf(work.value)
    if (stands === 'running') return read({ kind: 'running' })
    if (stands !== 'waiting') return came()
    const { run } = work.value
    const isOver = run.kind === 'terminal' && run.terminal.outcome === 'completed'
    return read({ kind: isOver ? 'between' : 'running' })
  }

  /** A starting input a failed run gave back: no run takes it again by itself, so the work failed with that run. */
  const givenBack = (legal: LegalTenant, session: SessionId): Promise<PortRead<InputFate>> =>
    onceAtRest(legal, session, async () =>
      failedOr(await latestEnd(legal, session), { kind: 'waiting' }),
    )

  const workflowFate = async (
    legal: LegalTenant,
    session: SessionId,
  ): Promise<PortRead<InputFate>> => {
    const run = await runOf(calls, legal, session)
    if (run.kind !== 'read') return UNAVAILABLE
    if (run.value === null) return read({ kind: 'absent' })
    if (run.value.at === 'waiting') return read({ kind: 'waiting' })
    if (run.value.at === 'going') return read({ kind: 'running' })
    return byLatestEnd(legal, session, true)
  }

  const answeredFate = async (
    legal: LegalTenant,
    session: SessionId,
    fate: Extract<SessionInputFate, { kind: 'answered' }>,
    workflow: boolean,
  ): Promise<PortRead<InputFate>> => {
    // A workflow is its one run: it is over when that run is, and its failure is read back with its node.
    if (workflow)
      return fate.terminal === 'active'
        ? read({ kind: 'running' })
        : byLatestEnd(legal, session, true)
    if (fate.terminal === 'active') return read({ kind: 'running' })
    if (fate.terminal === 'cancelled') return read(CANCELLED)
    if (fate.terminal === 'failed') return failedOr(await latestEnd(legal, session), FAILED)
    return onceAtRest(legal, session, () => byLatestEnd(legal, session, false))
  }

  /** Dispatch may be denied to ask of the input: then the session itself tells how its work stands. */
  const fateByItself = async (
    tenant: TenantId,
    { session, mode }: Started,
  ): Promise<PortRead<InputFate>> => {
    const legal = legalTenantOf(tenant)
    if (legal === undefined) return read({ kind: 'absent' })
    const run = await runOf(calls, legal, sessionId(session), hasBegun)
    if (run.kind !== 'read') return UNAVAILABLE
    if (run.value === null) return read({ kind: 'absent' })
    if (run.value.at === 'waiting') return read({ kind: 'waiting' })
    const came = () => byLatestEnd(legal, sessionId(session), mode === 'workflow')
    return onceAtRest(legal, sessionId(session), came)
  }

  return {
    async startFate(tenant, dispatch): Promise<PortRead<InputFate>> {
      const start = await startOf(calls, tenant, dispatch)
      if (start === 'absent') return fateByItself(tenant, dispatch)
      if (start === 'unknown') return UNAVAILABLE
      const { legal, fate } = start
      const session = sessionId(dispatch.session)
      const workflow = dispatch.mode === 'workflow'
      switch (fate.kind) {
        case 'pending':
          if (workflow) return workflowFate(legal, session)
          return fate.returnedFrom === null ? read({ kind: 'waiting' }) : givenBack(legal, session)
        case 'taken':
          return read({ kind: 'running' })
        case 'settled':
          return read({ kind: 'cancelled', detail: `settled by ${fate.by}` })
        case 'refused':
          return read({ kind: 'failed', detail: `refused: ${fate.reason}` })
        case 'answered':
          return answeredFate(legal, session, fate, workflow)
      }
    },

    async cancelStart(tenant, dispatch): Promise<CancelAnswer> {
      const start = await startOf(calls, tenant, dispatch)
      const legal = legalTenantOf(tenant)
      if (start === 'unknown') return UNKNOWN
      if (legal === undefined) return STOPPED
      const to = sessionId(dispatch.session)
      const workflow = dispatch.mode === 'workflow'
      const found: PortRead<Standing | null> =
        start === 'absent'
          ? await runOf(calls, legal, to, hasBegun)
          : workflow && start.fate.kind === 'pending'
            ? await runOf(calls, legal, to)
            : read(standingOf(start.fate))
      if (found.kind !== 'read') return UNKNOWN
      if (found.value === null) return STOPPED
      const stands = found.value
      if (stands.at === 'waiting') return REQUESTED
      if (stands.at === 'over' && workflow)
        return stands.run === null ? STOPPED : settled(calls, legal, to, stands.run)
      const run = stands.at === 'over' ? await laterRun(calls, legal, to) : stands.run
      if (run === undefined) return UNKNOWN
      if (run === null) return STOPPED
      const cancelled = await called(() =>
        calls.cancelRun({
          tenant: legal,
          session: to,
          operation: cancelOperationOf(legal, to, stands.at === 'over' ? run : null),
          run,
        }),
      )
      return cancelled !== 'unknown' && 'ok' in cancelled ? REQUESTED : UNKNOWN
    },
  }
}
