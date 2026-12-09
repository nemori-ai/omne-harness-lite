import type {
  CancelAnswer,
  DispatchSessions,
  InputFate,
  PortRead,
  Started,
} from '@omne-harness/dispatch'
import type { TenantId } from '@omne-harness/dispatch-contract'
import type { TenantId as LegalTenant } from '@omne-harness/legal-identity'
import type {
  InputFate as SessionInputFate,
  RunId,
  RunState,
  SessionId,
  WorkSnapshot,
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
import { UNAVAILABLE, called, read, sessionId } from './support.ts'

const FAILED: InputFate = Object.freeze({ kind: 'failed', detail: 'the run failed' })
const CANCELLED: InputFate = Object.freeze({ kind: 'cancelled', detail: 'the run was cancelled' })

/** No run going, no input waiting and no call in the background: nothing will move the session by itself. */
const quiet = (work: WorkSnapshot): boolean =>
  work.run.kind !== 'active' &&
  work.pending.length === 0 &&
  (work.backgroundPlaceholders ?? []).length === 0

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

function standingOfRun(run: RunState): Standing {
  switch (run.kind) {
    case 'none':
      return WAITING
    case 'active':
      return { at: 'going', run: run.run }
    case 'terminal':
      return { at: 'over', run: run.terminal.run }
  }
}
const REQUESTED: CancelAnswer = Object.freeze({ kind: 'requested' })
const UNKNOWN: CancelAnswer = Object.freeze({ kind: 'unknown' })

const endedBy = ({ outcome, reason, node }: RunEnd, located: boolean): InputFate =>
  outcome === 'failed'
    ? { kind: 'failed', detail: failedDetail(reason, located ? node : null) }
    : CANCELLED

const failedOr = (end: PortRead<RunEnd>, otherwise: InputFate): PortRead<InputFate> => {
  if (end.kind !== 'read') return UNAVAILABLE
  return read(end.value.outcome === 'failed' ? endedBy(end.value, false) : otherwise)
}

/** The fate of the starting input: absent for no such input or tenant, unknown when it cannot be read now. */
async function startOf(calls: SessionCalls, tenant: TenantId, dispatch: Started): Promise<Start> {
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

async function workflowRunOf(
  calls: SessionCalls,
  legal: LegalTenant,
  session: SessionId,
): Promise<PortRead<Standing | null>> {
  const work = await calls.work({ tenant: legal, session }).catch(() => UNAVAILABLE)
  if (work.kind !== 'read') return UNAVAILABLE
  return read(work.value === null ? null : standingOfRun(work.value.run))
}

/** The starting input of a dispatched session: where it is, whether an input is there, and the stop of its run. */
export function createFollowing(
  calls: SessionCalls,
): Pick<DispatchSessions, 'startFate' | 'has' | 'cancelStart'> {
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
    if (end.kind !== 'read') return UNAVAILABLE
    const { outcome, reply } = end.value
    return read(outcome === 'completed' ? { kind: 'ended', reply } : endedBy(end.value, located))
  }

  /** A starting input a failed run gave back: no run takes it again by itself, so the work failed with that run. */
  const givenBack = async (
    legal: LegalTenant,
    session: SessionId,
  ): Promise<PortRead<InputFate>> => {
    const work = await calls.work({ tenant: legal, session }).catch(() => UNAVAILABLE)
    if (work.kind !== 'read') return UNAVAILABLE
    if (work.value === null) return read({ kind: 'absent' })
    if (work.value.run.kind === 'active') return read({ kind: 'running' })
    return failedOr(await latestEnd(legal, session), { kind: 'waiting' })
  }

  const workflowFate = async (
    legal: LegalTenant,
    session: SessionId,
  ): Promise<PortRead<InputFate>> => {
    const run = await workflowRunOf(calls, legal, session)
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
    // The work can go on past its first run: it is over when the session is quiet.
    const work = await calls.work({ tenant: legal, session }).catch(() => UNAVAILABLE)
    if (work.kind !== 'read') return UNAVAILABLE
    if (work.value === null) return read({ kind: 'absent' })
    if (!quiet(work.value)) return read({ kind: 'running' })
    return byLatestEnd(legal, session, false)
  }

  const settled = async (legal: LegalTenant, session: SessionId, run: string) => {
    const nodes = await settledNodesOf(
      (cursor, pageBytes) =>
        calls.history({ tenant: legal, session, kinds: STANDING_KINDS, cursor, pageBytes }),
      run,
    )
    if (nodes.kind !== 'read') return UNKNOWN
    return nodes.value === null ? REQUESTED : { kind: 'stopped' as const, nodes: nodes.value }
  }

  return {
    async startFate(tenant, dispatch): Promise<PortRead<InputFate>> {
      const start = await startOf(calls, tenant, dispatch)
      if (start === 'absent') return read({ kind: 'absent' })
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

    async has(tenant, session, input): Promise<PortRead<boolean>> {
      const legal = legalTenantOf(tenant)
      if (legal === undefined) return read(false)
      const to = sessionId(session)
      const answer = await called(() =>
        calls.fate({
          tenant: legal,
          session: to,
          input: identitiesOf(legal, 'report', input, to).input,
        }),
      )
      if (answer === 'unknown') return UNAVAILABLE
      if ('ok' in answer) return read(true)
      return answer.failure.kind === 'denied' ? read(false) : UNAVAILABLE
    },

    async cancelStart(tenant, dispatch): Promise<CancelAnswer> {
      const start = await startOf(calls, tenant, dispatch)
      if (start === 'absent') return STOPPED
      if (start === 'unknown') return UNKNOWN
      const { legal } = start
      const to = sessionId(dispatch.session)
      const workflow = dispatch.mode === 'workflow'
      const found: PortRead<Standing | null> =
        workflow && start.fate.kind === 'pending'
          ? await workflowRunOf(calls, legal, to)
          : read(standingOf(start.fate))
      if (found.kind !== 'read') return UNKNOWN
      if (found.value === null) return STOPPED
      const stands = found.value
      if (stands.at === 'waiting') return REQUESTED
      if (stands.at === 'over') {
        const { run } = stands
        return workflow && run !== null ? settled(legal, to, run) : STOPPED
      }
      const cancelled = await called(() =>
        calls.cancelRun({
          tenant: legal,
          session: to,
          operation: cancelOperationOf(legal, to),
          run: stands.run,
        }),
      )
      return cancelled !== 'unknown' && 'ok' in cancelled ? REQUESTED : UNKNOWN
    },
  }
}
