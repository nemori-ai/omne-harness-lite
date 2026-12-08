import assert from 'node:assert/strict'
import type { LegChange, LiveLegs, OfferInput, SessionInputPort } from '../legs.ts'
import type { LegRef } from '../values.ts'

export type LegsCase = Readonly<{
  name: string
  run(make: (sessionInput: SessionInputPort) => Promise<LiveLegs>): Promise<void>
}>

const T = 'tenant-a'
const S = 'session-1'
const asked: OfferInput = {
  tenant: T,
  session: S,
  login: 'login-1',
  request: 'r1',
  offer: 'sdp-offer',
}
const accept: SessionInputPort = async () => ({ kind: 'accepted' })

async function opened(legs: LiveLegs, input: OfferInput = asked): Promise<LegRef> {
  const reply = await legs.offer(input)
  assert.equal(reply.kind, 'leg', JSON.stringify(reply))
  if (reply.kind !== 'leg') throw new Error('unreachable')
  return reply.view.leg
}

function watch(legs: LiveLegs, leg: LegRef, login: string): LegChange[] {
  const seen: LegChange[] = []
  const reply = legs.subscribe({ tenant: leg.tenant, login, leg }, change => seen.push(change))
  assert.equal(reply.kind, 'subscribed')
  return seen
}

const call = (leg: LegRef, name: string) => ({ leg, tenant: leg.tenant, call: name })

/** What every registry of legs answers, whatever keeps it. */
export const legsConformance: readonly LegsCase[] = [
  {
    name: 'opens a ready leg, gives the session one input with it, and the same request again finds that leg',
    async run(make) {
      const inputs: unknown[] = []
      const legs = await make(async input => (inputs.push(input), { kind: 'accepted' }))
      const leg = await opened(legs)
      assert.deepEqual([leg.tenant, leg.session], [T, S])
      assert.deepEqual(inputs, [{ tenant: T, session: S, login: 'login-1', leg }])
      assert.deepEqual(await legs.offer(asked), { kind: 'leg', view: { leg, state: 'ready' } })
      assert.deepEqual(await legs.recognize(asked), { kind: 'leg', view: { leg, state: 'ready' } })
      assert.equal(inputs.length, 1)
    },
  },
  {
    name: 'refuses another login while a leg is open; a new request of the same login supersedes a ready one',
    async run(make) {
      const legs = await make(accept)
      const old = await opened(legs)
      const seen = watch(legs, old, 'login-1')
      assert.deepEqual(await legs.offer({ ...asked, login: 'login-2', request: 'x' }), {
        kind: 'refused',
        reason: 'already-in-call',
      })
      const fresh = await opened(legs, { ...asked, request: 'r2', offer: 'sdp-2' })
      const superseded = { leg: old, state: 'ended', reason: { kind: 'superseded', by: fresh } }
      assert.deepEqual(seen.at(-1), { kind: 'changed', view: superseded })
      assert.deepEqual(await legs.take(call(old, 'c1')), { kind: 'offer', offer: 'sdp-2' })
      assert.deepEqual(await legs.offer({ ...asked, request: 'r3' }), {
        kind: 'refused',
        reason: 'connecting',
      })
    },
  },
  {
    name: 'gives the offer to one call only, takes the answer from that call only, and pushes it to the login that offered',
    async run(make) {
      const legs = await make(accept)
      const leg = await opened(legs)
      const mine = watch(legs, leg, 'login-1')
      const theirs = watch(legs, leg, 'login-2')
      assert.deepEqual(await legs.take(call(leg, 'c1')), { kind: 'offer', offer: 'sdp-offer' })
      assert.deepEqual(await legs.take(call(leg, 'c1')), { kind: 'offer', offer: 'sdp-offer' })
      assert.deepEqual(await legs.take(call(leg, 'c2')), {
        kind: 'refused',
        reason: 'already-taken',
      })
      const refused = { kind: 'refused', reason: 'not-taker' }
      assert.deepEqual(await legs.answer({ ...call(leg, 'c2'), answer: 'forged' }), refused)
      assert.deepEqual(await legs.answer({ ...call(leg, 'c1'), answer: 'sdp-answer' }), {
        kind: 'done',
      })
      assert.deepEqual(await legs.answer({ ...call(leg, 'c1'), answer: 'sdp-answer' }), {
        kind: 'done',
      })
      const answered = { kind: 'answer', leg, answer: 'sdp-answer' }
      assert.deepEqual(
        mine.filter(each => each.kind === 'answer'),
        [answered],
      )
      assert.deepEqual(
        theirs.filter(each => each.kind === 'answer'),
        [],
      )
      assert.deepEqual(theirs.at(-1), { kind: 'changed', view: { leg, state: 'connected' } })
      assert.deepEqual(await legs.offer({ ...asked, request: 'r9' }), {
        kind: 'refused',
        reason: 'in-call',
      })
    },
  },
  {
    name: 'answers a leg of another tenant, or one it does not know, as unavailable on every call-side entry',
    async run(make) {
      const legs = await make(accept)
      const leg = await opened(legs)
      const stranger = { leg, tenant: 'tenant-b', call: 'c1' }
      const unknown = { leg: { ...leg, leg: 'no-such-leg' }, tenant: T, call: 'c1' }
      for (const each of [stranger, unknown]) {
        assert.deepEqual(await legs.take(each), { kind: 'unavailable' })
        assert.deepEqual(await legs.answer({ ...each, answer: 'a' }), { kind: 'unavailable' })
        assert.deepEqual(await legs.notOpened({ ...each, cause: 'unknown' }), {
          kind: 'unavailable',
        })
        assert.deepEqual(await legs.closed({ ...each, outcome: 'completed' }), {
          kind: 'unavailable',
        })
      }
      assert.deepEqual(await legs.leave({ tenant: 'tenant-b', leg }), { kind: 'unavailable' })
      assert.deepEqual(await legs.take(call(leg, 'c1')), { kind: 'offer', offer: 'sdp-offer' })
    },
  },
  {
    name: 'ends a leg the session refused as not opened, with the reason as the session gave it',
    async run(make) {
      const legs = await make(async () => ({
        kind: 'refused',
        reason: 'the agent of this session takes no calls',
      }))
      const reply = await legs.offer(asked)
      assert.equal(reply.kind, 'leg')
      if (reply.kind !== 'leg') return
      const reason = {
        kind: 'not-opened',
        cause: { by: 'session', reason: 'the agent of this session takes no calls' },
      }
      assert.deepEqual(reply.view, { leg: reply.view.leg, state: 'ended', reason })
      const seen = watch(legs, reply.view.leg, 'login-1')
      assert.deepEqual(seen, [{ kind: 'changed', view: reply.view }])
    },
  },
  {
    name: 'ends a leg once on leave, failure or close; after that a late answer finds the peer gone',
    async run(make) {
      const legs = await make(accept)
      const left = await opened(legs)
      await legs.take(call(left, 'c1'))
      assert.deepEqual(await legs.leave({ tenant: T, leg: left }), {
        kind: 'leg',
        view: { leg: left, state: 'ended', reason: { kind: 'left' } },
      })
      assert.deepEqual(await legs.answer({ ...call(left, 'c1'), answer: 'late' }), {
        kind: 'refused',
        reason: 'peer-gone',
      })
      assert.deepEqual(await legs.closed({ ...call(left, 'c1'), outcome: 'completed' }), {
        kind: 'done',
      })
      const failed = await opened(legs, { ...asked, request: 'r2' })
      await legs.take(call(failed, 'c2'))
      assert.deepEqual(await legs.notOpened({ ...call(failed, 'c2'), cause: 'refused' }), {
        kind: 'done',
      })
      assert.deepEqual(await legs.recognize({ ...asked, request: 'r2' }), {
        kind: 'leg',
        view: {
          leg: failed,
          state: 'ended',
          reason: { kind: 'not-opened', cause: { by: 'upstream', cause: 'refused' } },
        },
      })
      const closed = await opened(legs, { ...asked, request: 'r3' })
      await legs.take(call(closed, 'c3'))
      await legs.answer({ ...call(closed, 'c3'), answer: 'a' })
      assert.deepEqual(await legs.closed({ ...call(closed, 'c3'), outcome: 'completed' }), {
        kind: 'done',
      })
      assert.deepEqual(await legs.leave({ tenant: T, leg: closed }), {
        kind: 'leg',
        view: {
          leg: closed,
          state: 'ended',
          reason: { kind: 'call-closed', outcome: 'completed' },
        },
      })
    },
  },
  {
    name: 'ends a leg as lost when the way of the device goes, tells its watchers once, and only for its tenant',
    async run(make) {
      const legs = await make(accept)
      const leg = await opened(legs)
      await legs.take(call(leg, 'c1'))
      await legs.answer({ ...call(leg, 'c1'), answer: 'a' })
      const seen = watch(legs, leg, 'login-1')
      assert.deepEqual(await legs.lose({ tenant: 'tenant-b', leg }), { kind: 'unavailable' })
      const lost = { leg, state: 'ended', reason: { kind: 'runtime-lost' } } as const
      assert.deepEqual(await legs.lose({ tenant: T, leg }), { kind: 'leg', view: lost })
      assert.deepEqual(await legs.lose({ tenant: T, leg }), { kind: 'leg', view: lost })
      assert.deepEqual(seen, [
        { kind: 'answer', leg, answer: 'a' },
        { kind: 'changed', view: { leg, state: 'connected' } },
        { kind: 'changed', view: lost },
      ])
    },
  },
]
