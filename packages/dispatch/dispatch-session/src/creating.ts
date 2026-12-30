import type {
  CreateAnswer,
  DispatchSessions,
  MadeAnswer,
  SessionToCreate,
} from '@omne-harness/dispatch'
import type { DispatchId, SessionRef, TenantId } from '@omne-harness/dispatch-contract'
import type { JsonValue } from '@omne-harness/json-text'
import type { TenantId as LegalTenant } from '@omne-harness/legal-identity'
import {
  defaultTitle,
  loopGraphDigest,
  parseForkPoint,
  parsePlace,
  placeOf,
  placeText,
  type InputId,
  type SessionCreation,
  type SessionFailure,
  type SessionPlace,
} from '@omne-harness/session-contract'
import { startOf } from './following.ts'
import { instructionText, reminderInput } from './inputs.ts'
import type { Called, CreationOfDispatch, SessionCalls } from './ports.ts'
import { archiveOperationOf, identitiesOf, legalTenantOf } from './sources.ts'
import {
  UNAVAILABLE,
  UNSETTLED,
  called,
  hasBegun,
  modesOf,
  read,
  sessionId,
  workOf,
} from './support.ts'

const NO_MOMENT = 'the spawn has no moment to fork its session at'
const NO_PLACE = 'the dispatch does not say where its session works'

/** Where the session of a spawn starts from: the dispatching session at the moment its dispatch fixed; null when it holds none. */
function forkOf(dispatch: SessionToCreate['dispatch']): Pick<SessionCreation, 'fork'> | null {
  if (dispatch.mode !== 'spawn') return {}
  const point = dispatch.context === null ? null : parseForkPoint(dispatch.context)
  return point === null ? null : { fork: { source: sessionId(dispatch.dispatcher), point } }
}

const BASIS = (dispatch: string) => ({
  owner: '@omne-harness/dispatch-session',
  record: `dispatch/${dispatch}`,
  revision: '1',
  digest: `sha256:${dispatch.replace(/^dsp_/u, '')}`,
})

/** What a dispatch hands its session of the loop: the loop it named with its judgment, or a workflow's graph by its digest, judged by the dispatch and withdrawn from when the session closes. */
function loopOf(dispatch: SessionToCreate['dispatch']) {
  const { loop } = dispatch
  if (loop === null) return { standing: {}, handed: {} }
  if ('name' in loop) return { standing: { initialLoop: loop }, handed: {} }
  const initialLoop = {
    digest: loopGraphDigest(loop.graph as JsonValue),
    basis: BASIS(dispatch.id),
  }
  return {
    standing: { initialLoop, closing: 'withdraw' as const, once: true as const },
    handed: { loopGraph: loop.graph as JsonValue },
  }
}

function carriedOf({ allow }: SessionToCreate['dispatch']) {
  if (allow.length === 0) return {}
  return {
    carried: allow.map(({ capability, key, target }) => ({
      capabilityId: capability,
      enforcementKey: key,
      ...(target === undefined ? {} : { target }),
    })),
  }
}

/** The operation is named by the dispatch alone, so a creation held under it is this one: only the modes the dispatching session gave it changed since. */
const madeBefore = (failure: SessionFailure): boolean => failure.kind === 'conflict'

/** A denial is given before Session looks, so it says nothing of an earlier creation; every other refusal comes after one that was on its way. */
const isDenied = (failure: SessionFailure): boolean => failure.kind === 'denied'

const isPutAway = (answer: Called<unknown>): boolean =>
  answer !== 'unknown' &&
  ('ok' in answer || (answer.failure.kind === 'invalid' && answer.failure.field === 'intent'))

const detailOf = (failure: SessionFailure): string =>
  failure.kind === 'invalid' ? `invalid: ${failure.field}: ${failure.reason}` : failure.kind

/** The session a dispatch creates: derived from the tenant and the dispatch, so doing it again names the same one. */
export function sessionOfDispatch(tenant: TenantId, dispatch: DispatchId): SessionRef {
  const legal = legalTenantOf(tenant)
  if (legal === undefined) throw new TypeError('the tenant of a dispatch is not a tenant')
  return identitiesOf(legal, 'instruction', dispatch).session as unknown as SessionRef
}

function placeFor({ place, isolation }: SessionToCreate['dispatch']): string | null {
  if (isolation === null) return place
  return isolation.copies.kind === 'laid' ? isolation.copies.place : null
}

function withoutWork(
  { agent, mode, dispatcher, id }: SessionToCreate['dispatch'],
  place: SessionPlace,
): CreationOfDispatch {
  const [other, basis] = [sessionId(dispatcher), BASIS(id)]
  const standing =
    mode === 'handoff'
      ? ({ relation: { kind: 'handoff', origin: other, basis }, attendance: 'attended' } as const)
      : ({ relation: { kind: 'child', parent: other, basis }, attendance: 'unattended' } as const)
  return { agent, place, modes: null, standing: { ...standing, initial: null } }
}

export function createCreating(
  calls: SessionCalls,
): Pick<DispatchSessions, 'sessionOf' | 'placeOf' | 'create' | 'wasMade'> {
  const isThere = (tenant: LegalTenant, session: SessionRef) =>
    calls.isThereAfterWritesSent({ tenant, session: sessionId(session) }).catch(() => UNAVAILABLE)

  async function creationOf(
    tenant: LegalTenant,
    { dispatch, permission }: SessionToCreate,
    input: InputId,
    { fork, place }: Readonly<{ fork: Pick<SessionCreation, 'fork'>; place: SessionPlace }>,
  ): Promise<CreationOfDispatch | undefined> {
    const parent = sessionId(dispatch.dispatcher)
    const initial = reminderInput('instruction', input, instructionText(dispatch), {
      sender: parent,
    })
    const basis = BASIS(dispatch.id)
    const { agent } = dispatch
    const loop = loopOf(dispatch)
    // What the session is for is the work handed to it: its start is the title until a person names it.
    const title = dispatch.name ?? defaultTitle(dispatch.instruction)
    const chosen = {
      ...(dispatch.model === null ? {} : { initialModelSelection: dispatch.model }),
      ...(title === null ? {} : { title }),
    }
    if (dispatch.mode === 'handoff') {
      const relation = { kind: 'handoff', origin: parent, basis } as const
      return {
        agent,
        place,
        modes: null,
        standing: { relation, attendance: 'attended', initial, ...loop.standing, ...chosen },
      }
    }
    const now = await modesOf(calls, tenant, dispatch.dispatcher)
    if (now.kind !== 'read') return undefined
    const carried = carriedOf(dispatch)
    const relation = { kind: 'child', parent, basis, ...carried } as const
    return {
      agent,
      place,
      modes: { ...now.value, permission: permission as typeof now.value.permission },
      standing: {
        relation,
        attendance: 'unattended',
        initial,
        ...fork,
        ...loop.standing,
        ...chosen,
      },
      ...loop.handed,
    }
  }

  return {
    sessionOf: sessionOfDispatch,

    async placeOf(tenant, session) {
      const legal = legalTenantOf(tenant)
      if (legal === undefined) return UNAVAILABLE
      const work = await workOf(calls, legal, session)
      if (work.kind !== 'read' || work.value === null) return UNAVAILABLE
      const at = { tenant: legal, session: sessionId(session) }
      const checked = await calls
        .checkPlace({ ...at, place: placeOf(work.value), work: work.value })
        .catch(() => UNAVAILABLE)
      if (checked.kind !== 'read') return UNAVAILABLE
      const { value } = checked
      return read(
        value.kind === 'usable' ? { kind: 'usable', place: placeText(value.place) } : value,
      )
    },

    async create(tenant, creation): Promise<CreateAnswer> {
      const legal = legalTenantOf(tenant)
      if (legal === undefined) return { kind: 'failed', detail: 'not-a-tenant' }
      const identities = identitiesOf(legal, 'instruction', creation.dispatch.id)
      const fork = forkOf(creation.dispatch)
      if (fork === null) return { kind: 'failed', detail: NO_MOMENT }
      const place = parsePlace(placeFor(creation.dispatch) ?? '')
      if (place === null) return { kind: 'failed', detail: NO_PLACE }
      const built = await creationOf(legal, creation, identities.input, { fork, place })
      if (built === undefined) return { kind: 'unknown' }
      const answer = await called(() =>
        calls.create({
          tenant: legal,
          session: sessionId(creation.session),
          operation: identities.create,
          creation: built,
        }),
      )
      if (answer === 'unknown') return { kind: 'unknown' }
      if ('ok' in answer || madeBefore(answer.failure)) return { kind: 'created' }
      if (UNSETTLED.has(answer.failure.kind)) {
        const work = await workOf(calls, legal, creation.session)
        return { kind: work.kind === 'read' && work.value !== null ? 'created' : 'unknown' }
      }
      if (isDenied(answer.failure)) {
        const there = await isThere(legal, creation.session)
        if (there.kind !== 'read') return { kind: 'unknown' }
        if (there.value) return { kind: 'created' }
      }
      return { kind: 'failed', detail: detailOf(answer.failure) }
    },

    async wasMade(tenant, { session, dispatch }): Promise<MadeAnswer> {
      const legal = legalTenantOf(tenant)
      const place = parsePlace(placeFor(dispatch) ?? '')
      if (legal === undefined || place === null) return 'never'
      const started = { id: dispatch.id, session, mode: dispatch.mode }
      const start = await startOf(calls, tenant, started)
      if (start !== 'absent') return start === 'unknown' ? start : 'made'
      const at = { tenant: legal, session: sessionId(session) }
      const { create } = identitiesOf(legal, 'instruction', dispatch.id)
      const creation = withoutWork(dispatch, place)
      const taken = await called(() => calls.create({ ...at, operation: create, creation }))
      if (taken === 'unknown') return taken
      if ('failure' in taken) {
        const { failure } = taken
        if (UNSETTLED.has(failure.kind)) return 'unknown'
        if (!isDenied(failure) && !madeBefore(failure)) return 'never'
        const there = isDenied(failure) ? await isThere(legal, session) : read(true)
        if (there.kind !== 'read') return 'unknown'
        if (!there.value) return 'never'
        const work = await workOf(calls, legal, session)
        if (work.kind !== 'read' || work.value === null) return 'unknown'
        if (hasBegun(work.value)) return 'made'
      }
      const operation = archiveOperationOf(legal, at.session)
      const archived = await called(() => calls.archive({ ...at, operation }))
      return isPutAway(archived) ? 'never' : 'unknown'
    },
  }
}
