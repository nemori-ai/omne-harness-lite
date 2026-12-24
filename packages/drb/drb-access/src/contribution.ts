import type { AccessContribution } from '@omne-harness/access-cordis-contract'
import type {
  Actor,
  Asker,
  DrbId,
  FollowInput,
  MemberId,
  Outcome,
  Refusal,
} from '@omne-harness/drb-contract'
import { pageOf } from '@omne-harness/drb-contract'
import type { DrbProtocol, DrbRefusalBody } from '@omne-harness/drb-protocol'
import type { TenantId as LegalTenantId } from '@omne-harness/legal-identity'
import { createChangeObservation } from './observe-changes.ts'
import type { DrbChangeFeed, DrbFaces, DrbPrincipals } from './ports.ts'
import {
  changeIn,
  drbOf,
  recordOf,
  impactOf,
  memberViewOf,
  newMembersIn,
  plainOf,
  refIn,
  refusalOf,
  sleepIn,
  tenantTextOf,
  treeOf,
  viewOf,
} from './projection.ts'

export type DrbContributionInput = Readonly<{
  principals: DrbPrincipals
  faces: () => DrbFaces | undefined
  changes: () => DrbChangeFeed | undefined
}>

type Handlers = AccessContribution<DrbProtocol>['operations']
type Login = Parameters<DrbPrincipals['actingFor']>[0]

const UNAVAILABLE = Object.freeze({ outcome: 'basis-unavailable' as const })
const DENIED = Object.freeze({ outcome: 'denied' as const })
const UNKNOWN = Object.freeze({ outcome: 'unknown' as const })
const succeeded = <B>(body: B) => ({ outcome: 'succeeded', body }) as const
const recalled = <B>(again: boolean, body: B) =>
  again ? ({ outcome: 'no-change', body } as const) : succeeded(body)

type Refused =
  | Readonly<{ outcome: 'invalid'; body: DrbRefusalBody }>
  | Readonly<{ outcome: 'not-found'; body: DrbRefusalBody }>

/** Not found is one answer for absent, deleted and another tenant's; every other refusal is invalid. */
const refused = (refusal: Refusal): Refused =>
  refusal.code === 'not-found'
    ? { outcome: 'not-found', body: refusalOf(refusal) }
    : { outcome: 'invalid', body: refusalOf(refusal) }

/** A follow as the domain takes it: of the session named, or of the person who asks when none is. */
const followOf = (
  body: Readonly<{ drb: string; consumer?: string; member?: string }>,
): FollowInput => ({
  recipient:
    body.consumer === undefined ? { kind: 'person' } : { kind: 'session', consumer: body.consumer },
  drb: body.drb as DrbId,
  member: body.member ?? null,
})

async function settled<T>(call: () => Promise<Outcome<T>>): Promise<Outcome<T> | null> {
  try {
    return await call()
  } catch {
    return null
  }
}

/** Step four for reads: a throw, like an answer nobody knows, is an unavailable basis. */
async function reading<T, D>(call: () => Promise<Outcome<T>>, done: (value: T) => D) {
  const outcome = await settled(call)
  if (outcome?.kind === 'done') return done(outcome.value)
  return outcome?.kind === 'refused' ? refused(outcome.refusal) : UNAVAILABLE
}

/** Step four for commits: after a throw nobody knows whether the facts were written. */
async function committing<T, D>(call: () => Promise<Outcome<T>>, done: (value: T) => D) {
  const outcome = await settled(call)
  if (outcome === null) return UNKNOWN
  switch (outcome.kind) {
    case 'done':
      return done(outcome.value)
    case 'refused':
      return refused(outcome.refusal)
    case 'basis-unavailable':
      return UNAVAILABLE
    case 'unknown':
      return UNKNOWN
  }
}

type Ready = Readonly<{ outcome: null; faces: DrbFaces; asker: Asker; by: Actor }>

/** Steps one to three: the login acts for the tenant, the person is current, the services are here. */
async function prepare(
  input: DrbContributionInput,
  login: Login,
  tenant: LegalTenantId,
): Promise<Ready | typeof DENIED | typeof UNAVAILABLE> {
  const tenantText = tenantTextOf(tenant)
  try {
    const issued = await input.principals.actingFor(login, tenantText)
    if ('refused' in issued) return issued.refused === 'denied' ? DENIED : UNAVAILABLE
    const faces = input.faces()
    if (faces === undefined) return UNAVAILABLE
    const { asker, person } = input.principals.callerOf(issued.ok, tenantText)
    return { outcome: null, faces, asker, by: { kind: 'person', principal: person } }
  } catch {
    return UNAVAILABLE
  }
}

const id = (text: string) => text as DrbId

function manageHandlers(input: DrbContributionInput) {
  const list: Handlers['list'] = async (call, body) => {
    const ready = await prepare(input, call.principal, body.tenant)
    if (ready.outcome !== null) return ready
    const { state, text, limit } = body
    const query = { state, text, limit: limit + 1 }
    const asked = body.unnamed === true ? { ...query, unnamed: true as const } : query
    const listed = await reading(
      () => ready.faces.manage.list(ready.asker, asked),
      found => {
        const { items, more } = pageOf(found.drbs, limit)
        return succeeded({ drbs: items.map(drbOf), more, unnamed: found.unnamed })
      },
    )
    return listed.outcome === 'not-found' ? { outcome: 'invalid', body: listed.body } : listed
  }
  const show: Handlers['show'] = async (call, body) => {
    const ready = await prepare(input, call.principal, body.tenant)
    if (ready.outcome !== null) return ready
    return reading(
      () => ready.faces.manage.show(ready.asker, id(body.drb)),
      view => succeeded(viewOf(view)),
    )
  }
  const history: Handlers['history'] = async (call, body) => {
    const ready = await prepare(input, call.principal, body.tenant)
    if (ready.outcome !== null) return ready
    return reading(
      () =>
        ready.faces.manage.history(
          ready.asker,
          id(body.drb),
          body.after,
          body.limit + 1,
          body.kinds?.includes('woke') ? [...body.kinds, 'checked'] : body.kinds,
        ),
      read => {
        const { items, more } = pageOf(read, body.limit)
        return succeeded({ ...recordOf(items), more })
      },
    )
  }
  const create: Handlers['create'] = async (call, body) => {
    const ready = await prepare(input, call.principal, body.tenant)
    if (ready.outcome !== null) return ready
    const { title, purpose, scope, request } = body
    const members = newMembersIn(body.members)
    return committing(
      () =>
        ready.faces.manage.create(ready.asker, ready.by, {
          title,
          purpose,
          scope,
          members,
          request,
          ...sleepIn(body.sleep),
        }),
      made =>
        recalled(made.recalled, { drb: drbOf(made.drb), members: made.members.map(memberViewOf) }),
    )
  }
  const derive: Handlers['derive'] = async (call, body) => {
    const ready = await prepare(input, call.principal, body.tenant)
    if (ready.outcome !== null) return ready
    const { title, purpose, scope, request, reference } = body
    const keep = body.keep.map(each => ({
      member: each.member as MemberId,
      ...(each.ref === undefined ? {} : { ref: refIn(each.ref) }),
      ...(each.role === undefined
        ? {}
        : { role: { name: each.role.name, purpose: each.role.purpose } }),
    }))
    return committing(
      () =>
        ready.faces.manage.derive(ready.asker, ready.by, {
          title,
          purpose,
          scope,
          request,
          from: id(body.from),
          keep,
          reference,
          add: newMembersIn(body.add),
          ...sleepIn(body.sleep),
        }),
      made =>
        recalled(made.recalled, { drb: drbOf(made.drb), members: made.members.map(memberViewOf) }),
    )
  }
  const adjust: Handlers['adjust'] = async (call, body) => {
    const ready = await prepare(input, call.principal, body.tenant)
    if (ready.outcome !== null) return ready
    return committing(
      () =>
        ready.faces.manage.adjust(
          ready.asker,
          ready.by,
          id(body.drb),
          body.expected,
          changeIn(body.change),
        ),
      done => succeeded({ drb: drbOf(done.drb), added: [...done.added] }),
    )
  }
  return { list, show, history, create, derive, adjust }
}

function useHandlers(input: DrbContributionInput) {
  const use: Handlers['use'] = async (call, body) => {
    const ready = await prepare(input, call.principal, body.tenant)
    if (ready.outcome !== null) return ready
    return committing(
      () => ready.faces.use.use(ready.asker, ready.by, body.session, id(body.drb), body.controlId),
      () => succeeded({}),
    )
  }
  const leave: Handlers['leave'] = async (call, body) => {
    const ready = await prepare(input, call.principal, body.tenant)
    if (ready.outcome !== null) return ready
    return committing(
      () => ready.faces.use.leave(ready.asker, ready.by, body.session, body.controlId),
      left => succeeded({ left }),
    )
  }
  const subscribe: Handlers['subscribe'] = async (call, body) => {
    const ready = await prepare(input, call.principal, body.tenant)
    if (ready.outcome !== null) return ready
    if (body.filter !== null && plainOf(body.filter) !== null)
      return refused({
        code: 'invalid-request',
        reason: 'a DRB is followed as a whole or by one member: it takes no filter',
        next: 'name the member to follow one member',
      })
    return committing(
      () => ready.faces.use.subscribe(ready.asker, followOf(body)),
      value => succeeded(value),
    )
  }
  const unsubscribe: Handlers['unsubscribe'] = async (call, body) => {
    const ready = await prepare(input, call.principal, body.tenant)
    if (ready.outcome !== null) return ready
    return committing(
      () => ready.faces.use.unsubscribe(ready.asker, followOf(body)),
      value => succeeded(value),
    )
  }
  const follow: Handlers['follow'] = async (call, body) => {
    const ready = await prepare(input, call.principal, body.tenant)
    if (ready.outcome !== null) return ready
    return committing(
      () => ready.faces.use.subscribe(ready.asker, followOf(body)),
      value => succeeded(value),
    )
  }
  const unfollow: Handlers['unfollow'] = async (call, body) => {
    const ready = await prepare(input, call.principal, body.tenant)
    if (ready.outcome !== null) return ready
    return committing(
      () => ready.faces.use.unsubscribe(ready.asker, followOf(body)),
      value => succeeded(value),
    )
  }
  const handoff: Handlers['handoff'] = async (call, body) => {
    const ready = await prepare(input, call.principal, body.tenant)
    if (ready.outcome !== null) return ready
    const { to, request, words } = body
    return committing(
      () =>
        ready.faces.use.handoff(ready.asker, ready.by, { drb: id(body.drb), to, request, words }),
      () => succeeded({}),
    )
  }
  const note: Handlers['note'] = async (call, body) => {
    const ready = await prepare(input, call.principal, body.tenant)
    if (ready.outcome !== null) return ready
    const { member, words, request } = body
    return committing(
      () =>
        ready.faces.use.note(ready.asker, ready.by, { drb: id(body.drb), member, words, request }),
      done => recalled(done.recalled, { seq: done.seq }),
    )
  }
  return { use, leave, subscribe, unsubscribe, follow, unfollow, handoff, note }
}

function workHandlers(input: DrbContributionInput) {
  const doing: Handlers['do'] = async (call, body) => {
    const ready = await prepare(input, call.principal, body.tenant)
    if (ready.outcome !== null) return ready
    const { operation, request } = body
    return committing(
      () =>
        ready.faces.operate.do(ready.asker, ready.by, {
          drb: id(body.drb),
          operation,
          input: plainOf(body.input),
          request,
        }),
      done => recalled(done.recalled, { call: done.call, result: treeOf(done.result) }),
    )
  }
  const impact: Handlers['impact'] = async (call, body) => {
    const ready = await prepare(input, call.principal, body.tenant)
    if (ready.outcome !== null) return ready
    return reading(
      () => ready.faces.close.impact(ready.asker, id(body.drb), body.action),
      view => succeeded(impactOf(view)),
    )
  }
  const close =
    (action: 'release' | 'delete'): Handlers['release'] =>
    async (call, body) => {
      const ready = await prepare(input, call.principal, body.tenant)
      if (ready.outcome !== null) return ready
      return committing(
        () => ready.faces.close[action](ready.asker, ready.by, id(body.drb), body.basis),
        closed => succeeded({ drb: drbOf(closed.drb), pending: [...closed.pending] }),
      )
    }
  return { do: doing, impact, release: close('release'), delete: close('delete') }
}

export function createDrbContribution(
  input: DrbContributionInput,
): Omit<AccessContribution<DrbProtocol>, 'protocol'> {
  return {
    operations: { ...manageHandlers(input), ...useHandlers(input), ...workHandlers(input) },
    observations: { changed: createChangeObservation(input) },
  }
}
