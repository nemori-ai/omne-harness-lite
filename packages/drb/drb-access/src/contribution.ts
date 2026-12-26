import type { AccessContribution } from '@omne-harness/access-cordis-contract'
import type { DrbId, FollowInput, MemberId } from '@omne-harness/drb-contract'
import { pageOf } from '@omne-harness/drb-contract'
import type { DrbProtocol } from '@omne-harness/drb-protocol'
import { attachedHandlers } from './attached.ts'
import {
  committing,
  prepare,
  reading,
  recalled,
  refused,
  succeeded,
  type DrbContributionInput,
} from './handling.ts'
import { createChangeObservation } from './observe-changes.ts'
import {
  changeIn,
  drbOf,
  recordOf,
  impactOf,
  memberViewOf,
  newMembersIn,
  plainOf,
  refIn,
  sleepIn,
  treeOf,
  viewOf,
} from './projection.ts'

type Handlers = AccessContribution<DrbProtocol>['operations']

const id = (text: string) => text as DrbId

/** A follow as the domain takes it: of the session named, or of the person who asks when none is. */
const followOf = (
  body: Readonly<{ drb: string; consumer?: string; member?: string }>,
): FollowInput => ({
  recipient:
    body.consumer === undefined ? { kind: 'person' } : { kind: 'session', consumer: body.consumer },
  drb: body.drb as DrbId,
  member: body.member ?? null,
})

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
      () =>
        ready.faces.use.use(
          ready.asker,
          ready.by,
          body.session,
          id(body.drb),
          body.controlId,
          body.frees,
        ),
      () => succeeded({}),
    )
  }
  const leave: Handlers['leave'] = async (call, body) => {
    const ready = await prepare(input, call.principal, body.tenant)
    if (ready.outcome !== null) return ready
    return committing(
      () => ready.faces.use.leave(ready.asker, ready.by, body.session, body.controlId, body.frees),
      ({ left }) => succeeded({ left }),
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
    operations: {
      ...manageHandlers(input),
      ...useHandlers(input),
      ...attachedHandlers(input),
      ...workHandlers(input),
    },
    observations: { changed: createChangeObservation(input) },
  }
}
