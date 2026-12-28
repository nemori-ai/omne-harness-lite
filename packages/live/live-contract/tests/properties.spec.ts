import fc from 'fast-check'
import { expect, it } from 'vitest'
import { follow } from '../src/decide.ts'
import { createMemoryLegs } from '../src/testing/memory.ts'
import type { Leg, LegRef } from '../src/values.ts'

const RUNS = 600
const T = 't'
type Step =
  | Readonly<{ t: 'offer'; session: string; login: string; request: string }>
  | Readonly<{ t: 'leave' | 'expire'; pick: number }>
  | Readonly<{ t: 'take' | 'answer' | 'fail' | 'close'; pick: number; call: string }>
  | Readonly<{ t: 'refuse-next' }>

const pick = fc.nat({ max: 7 })
const call = fc.constantFrom('c1', 'c2', 'c3')
const step: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      t: fc.constant('offer' as const),
      session: fc.constantFrom('s1', 's2'),
      login: fc.constantFrom('me', 'other'),
      request: fc.constantFrom('r1', 'r2', 'r3'),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ t: fc.constantFrom('leave' as const, 'expire' as const), pick }),
  },
  {
    weight: 5,
    arbitrary: fc.record({
      t: fc.constantFrom('take' as const, 'answer' as const, 'fail' as const, 'close' as const),
      pick,
      call,
    }),
  },
  { weight: 1, arbitrary: fc.constant({ t: 'refuse-next' as const }) },
)

async function check(steps: readonly Step[]): Promise<void> {
  let refuseNext = false
  const legs = createMemoryLegs(async () => {
    const refused = refuseNext
    refuseNext = false
    return refused ? { kind: 'refused', reason: 'no calls' } : { kind: 'opened' }
  })
  const refs: LegRef[] = []
  const takers = new Map<string, string>()
  const endedAs = new Map<string, Leg>()
  const byId = () => new Map(legs.legs().map(leg => [leg.ref.leg, leg] as const))
  const target = (ref: LegRef) => {
    const known = byId()
    const leg = known.get(ref.leg)
    return leg === undefined ? undefined : follow(leg, each => known.get(each.leg))
  }
  for (const each of steps) {
    if (each.t === 'refuse-next') refuseNext = true
    else if (each.t === 'offer') {
      const { session, login, request } = each
      const reply = await legs.offer({
        tenant: T,
        session,
        login,
        request,
        offer: `${session}/${login}/${request}`,
      })
      if (reply.kind === 'leg') refs.push(reply.view.leg)
    } else {
      const ref = refs[each.pick % Math.max(refs.length, 1)]
      if (ref === undefined) continue
      if (!('call' in each)) {
        if (each.t === 'leave') await legs.leave({ tenant: T, leg: ref })
        else legs.expire(ref)
      } else {
        const before = target(ref)
        const input = { leg: ref, tenant: T, call: each.call }
        if (each.t === 'take') {
          const reply = await legs.take(input)
          if (reply.kind === 'offer') {
            const first = takers.get(reply.offer) ?? each.call
            expect(first, `LV-2: the offer ${reply.offer} went to a second call`).toBe(each.call)
            takers.set(reply.offer, first)
          }
        } else {
          const reply =
            each.t === 'answer'
              ? await legs.answer({ ...input, answer: 'a' })
              : each.t === 'fail'
                ? await legs.notOpened({ ...input, cause: 'unknown' })
                : await legs.closed({ ...input, outcome: 'completed' })
          const phase = before?.phase
          if (reply.kind === 'done' && phase !== undefined && phase.state !== 'ended')
            expect(phase.state !== 'ready' && phase.call, `LV-2: ${each.t} from ${each.call}`).toBe(
              each.call,
            )
        }
      }
    }
    const open = legs.legs().filter(leg => leg.phase.state !== 'ended')
    const sessions = open.map(leg => leg.ref.session)
    expect(new Set(sessions).size, 'LV-1: one open leg per session').toBe(sessions.length)
    for (const leg of legs.legs()) {
      const was = endedAs.get(leg.ref.leg)
      if (was !== undefined) expect(leg, 'an ended leg never changes').toEqual(was)
      else if (leg.phase.state === 'ended') endedAs.set(leg.ref.leg, leg)
    }
  }
}

it('holds LV-1, LV-2 and that ending is absorbing under any sequence of operations', async () => {
  const seen = new Set<string>()
  await fc.assert(
    fc.asyncProperty(fc.array(step, { maxLength: 30 }), async steps => {
      seen.add(JSON.stringify(steps))
      await check(steps)
    }),
    { numRuns: RUNS, seed: 2086 },
  )
  console.log(`live legs property: ${String(seen.size)} distinct sequences of ${String(RUNS)}`)
  expect(seen.size).toBeGreaterThan(RUNS / 2)
})

it('following a superseded leg stops at the last one it can find, and at a loop', () => {
  const ref = (leg: string): LegRef => ({ tenant: T, session: 's', leg })
  const gone = (leg: string, by: string): Leg => ({
    ref: ref(leg),
    front: 'a',
    login: 'me',
    request: leg,
    offer: leg,
    phase: { state: 'ended', reason: { kind: 'superseded', by: ref(by) } },
  })
  const known = new Map([
    ['a', gone('a', 'b')],
    ['b', gone('b', 'missing')],
    ['x', gone('x', 'y')],
    ['y', gone('y', 'x')],
  ])
  const find = (each: LegRef) => known.get(each.leg)
  expect(follow(gone('a', 'b'), find).ref.leg).toBe('b')
  expect(follow(gone('x', 'y'), find).ref.leg).toBe('x')
})
