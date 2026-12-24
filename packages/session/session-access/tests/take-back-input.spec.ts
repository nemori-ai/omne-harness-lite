import { describe, expect, it } from 'vitest'
import { takeBackOf, type InputId, type SessionId } from '@omne-harness/session-contract'
import {
  DEFINITION,
  createWorld,
  fixtureLogin,
  loginIdentity,
  type FixtureLogin,
  type World,
} from './fixtures/world.ts'

const ALICE = fixtureLogin('a')
const BOB = fixtureLogin('b')
const signal = new AbortController().signal
const as = (login: FixtureLogin) => ({ principal: loginIdentity(login), messageId: 'm-1', signal })

async function created(world: World): Promise<string> {
  const answer = await world.contribution.operations['create-session'](
    { principal: world.issue(ALICE), messageId: 'm-0', signal },
    { createCallId: 'create-1', definition: DEFINITION, purpose: 'hello' },
  )
  if (answer.outcome !== 'succeeded') throw new Error(`fixture create answered ${answer.outcome}`)
  return answer.body.session
}

const takeBack = (world: World, session: string, who = ALICE) =>
  world.contribution.operations['take-back-input'](as(who), {
    tenant: ALICE.tenant,
    session,
    input: 'input-1',
  })

describe('take-back-input', () => {
  it('asks Session once for each input by the identity it derives, and says when it recalled the answer', async () => {
    const world = createWorld()
    const session = await created(world)
    expect(await takeBack(world, session)).toEqual({
      outcome: 'succeeded',
      body: { recovered: false },
    })
    expect(await takeBack(world, session)).toEqual({
      outcome: 'succeeded',
      body: { recovered: true },
    })
    const [call] = world.session.controls.calls().filter(item => item.method === 'takeBackInput')
    expect(call?.operation).toBe(
      takeBackOf(ALICE.tenant, session as SessionId, 'input-1' as InputId),
    )
  })

  it.each([
    [
      { kind: 'conflict', operation: 'sop' },
      { outcome: 'conflict', body: {} },
    ],
    [{ kind: 'archived' }, { outcome: 'archived', body: {} }],
    [{ kind: 'commit-unknown', operation: 'sop' }, { outcome: 'unknown' }],
    [{ kind: 'unavailable', owner: 'x', diagnostic: 'y' }, { outcome: 'basis-unavailable' }],
  ] as const)('answers what Session refused: %j', async (failure, answer) => {
    const world = createWorld()
    const session = await created(world)
    world.session.controls.failWith(failure as never)
    expect(await takeBack(world, session)).toMatchObject(answer)
  })

  it('answers a login of another tenant as it answers a session that does not exist', async () => {
    const world = createWorld()
    const session = await created(world)
    const elsewhere = await takeBack(world, session, BOB)
    expect(elsewhere).toEqual(await takeBack(world, 'f'.repeat(64)))
    expect(elsewhere).toEqual({ outcome: 'denied' })
  })
})
