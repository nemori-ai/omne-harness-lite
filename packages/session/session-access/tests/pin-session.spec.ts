import { describe, expect, it } from 'vitest'
import type { SessionId } from '@omne-harness/session-contract'
import {
  DEFINITION,
  createWorld,
  fixtureLogin,
  loginIdentity,
  type World,
} from './fixtures/world.ts'

const signal = new AbortController().signal
const ops = (world: World) => world.contribution.operations
const as = <P>(principal: P) => ({ principal, messageId: 'm-1', signal })
const ALICE = fixtureLogin('a')

async function created(world: World): Promise<SessionId> {
  const answer = await ops(world)['create-session'](as(world.issue(ALICE)), {
    createCallId: 'create-1',
    definition: DEFINITION,
    purpose: 'hello',
  })
  if (answer.outcome !== 'succeeded') throw new Error(`fixture create answered ${answer.outcome}`)
  return answer.body.session as SessionId
}

const pin = (world: World, session: string, pinned: boolean, controlId = 'control-1') =>
  ops(world)['pin-session'](as(loginIdentity(ALICE)), {
    tenant: ALICE.tenant,
    session,
    controlId,
    pinned,
  })

const changes = (world: World) =>
  world.session.controls.calls().filter(call => call.method === 'change')

describe('pin-session', () => {
  it.each([true, false])('commits %s as a declaration of the login that asked', async pinned => {
    const world = createWorld()
    const session = await created(world)
    expect(await pin(world, session, pinned)).toEqual({
      outcome: 'succeeded',
      body: { controlId: 'control-1', pinned },
    })
    expect(changes(world)[0]?.input).toEqual({
      kind: 'pinned',
      value: pinned,
      authorization: expect.objectContaining({ owner: 'login-entry' }),
    })
  })

  it('names one operation by its control identity', async () => {
    const world = createWorld()
    const session = await created(world)
    await pin(world, session, true, 'control-7')
    await pin(world, session, true, 'control-7')
    await pin(world, session, false, 'control-8')
    const [first, again, other] = changes(world).map(call => call.operation)
    expect(again).toBe(first)
    expect(other).not.toBe(first)
  })

  it('an unconfirmed commit answers unknown', async () => {
    const world = createWorld()
    const session = await created(world)
    world.session.controls.throwOn('change', new Error('connection lost'))
    expect(await pin(world, session, true)).toEqual({ outcome: 'unknown' })
  })

  it.each(['conflict', 'not-found'] as const)(
    'Session refusing the commit (%s) is answered as that refusal',
    async kind => {
      const world = createWorld()
      const session = await created(world)
      world.session.controls.failNext({ kind } as never)
      expect(await pin(world, session, true)).toEqual({ outcome: kind, body: {} })
    },
  )

  it('a login that cannot act for the tenant, or has no login fact, commits nothing', async () => {
    for (const fault of ['denied', 'undescribed'] as const) {
      const world = createWorld()
      const session = await created(world)
      if (fault === 'denied') world.refuseTargets('denied')
      else world.breakFacts('undescribed')
      expect(await pin(world, session, true)).toEqual({
        outcome: fault === 'denied' ? 'denied' : 'basis-unavailable',
      })
      expect(changes(world)).toEqual([])
    }
  })
})
