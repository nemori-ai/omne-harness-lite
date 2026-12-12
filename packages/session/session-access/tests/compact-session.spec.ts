import { describe, expect, it } from 'vitest'
import type { SessionFailure, SessionId } from '@omne-harness/session-contract'
import {
  DEFINITION,
  createWorld,
  fixtureLogin,
  loginIdentity,
  type World,
} from './fixtures/world.ts'

const signal = new AbortController().signal
const ALICE = fixtureLogin('a')
const BOB = fixtureLogin('b')

async function created(world: World) {
  const answer = await world.contribution.operations['create-session'](
    { principal: world.issue(ALICE), messageId: 'm-1', signal },
    { createCallId: 'create-1', definition: DEFINITION, purpose: 'hello' },
  )
  if (answer.outcome !== 'succeeded') throw new Error(`fixture create answered ${answer.outcome}`)
  return answer.body.session as SessionId
}

const compact = (world: World, session: string, login = ALICE, controlId = 'control-1') =>
  world.contribution.operations['compact-session'](
    { principal: loginIdentity(login), messageId: 'm-2', signal },
    { tenant: login.tenant, session, controlId },
  )

describe('compact-session', () => {
  it('answers what the session answered, and asks it under one operation for one control id', async () => {
    const world = createWorld()
    const session = await created(world)
    // The double holds a request already: the session answers the one in hand.
    expect(await compact(world, session)).toEqual({
      outcome: 'succeeded',
      body: { kind: 'already', starts: null },
    })
    await compact(world, session)
    await compact(world, session, ALICE, 'control-2')
    const asked = world.session.controls
      .calls()
      .filter(call => call.method === 'compactSession')
      .map(call => call.operation)
    expect(asked).toHaveLength(3)
    expect(asked[0]).toBeDefined()
    expect(asked[0]).toBe(asked[1])
    expect(asked[2]).not.toBe(asked[0])
  })

  it.each([
    [
      { kind: 'changed', revision: '7' },
      { outcome: 'conflict', body: { reason: 'changed' } },
    ],
    [{ kind: 'archived' }, { outcome: 'archived', body: {} }],
    [
      { kind: 'frozen', verdict: { capability: 'wordcount' } },
      { outcome: 'frozen', body: { capability: 'wordcount' } },
    ],
    [{ kind: 'unavailable', owner: 'x', diagnostic: 'y' }, { outcome: 'basis-unavailable' }],
  ] as const)('says why the request was not kept: %j', async (failure, expected) => {
    const world = createWorld()
    const session = await created(world)
    world.session.controls.failWith(failure as unknown as SessionFailure)
    expect(await compact(world, session)).toEqual(expected)
  })

  it('answers one who may not continue the session as it answers for a session that is not there', async () => {
    const world = createWorld()
    const session = await created(world)
    const stranger = await compact(world, session, BOB)
    expect(stranger.outcome).not.toBe('succeeded')
    expect(stranger).toEqual(await compact(world, 'no-such-session', BOB))
  })
})
