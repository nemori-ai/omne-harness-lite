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

const rename = (world: World, session: string, title: string | null, controlId = 'control-1') =>
  ops(world)['rename-session'](as(loginIdentity(ALICE)), {
    tenant: ALICE.tenant,
    session,
    controlId,
    title,
  })

const changes = (world: World) =>
  world.session.controls.calls().filter(call => call.method === 'change')

describe('rename-session', () => {
  it('commits the name folded, as a declaration of the login that gave it', async () => {
    const world = createWorld()
    const session = await created(world)
    expect(await rename(world, session, '  发布前\n的  检查 ')).toEqual({
      outcome: 'succeeded',
      body: { controlId: 'control-1', title: '发布前 的 检查' },
    })
    const [change] = changes(world)
    expect(change?.input).toEqual({
      kind: 'title',
      value: '发布前 的 检查',
      authorization: expect.objectContaining({ owner: 'login-entry' }),
    })
  })

  it.each([null, '', ' \n\t '])('takes the name away for %j', async title => {
    const world = createWorld()
    const session = await created(world)
    expect(await rename(world, session, title)).toEqual({
      outcome: 'succeeded',
      body: { controlId: 'control-1', title: null },
    })
    expect(changes(world)[0]?.input).toMatchObject({ kind: 'title', value: null })
  })

  it('takes 80 characters as a person reads them, and refuses 81 before anything is committed', async () => {
    const world = createWorld()
    const session = await created(world)
    expect(await rename(world, session, '😀'.repeat(80))).toMatchObject({ outcome: 'succeeded' })
    expect(await rename(world, session, '字'.repeat(81), 'control-2')).toEqual({
      outcome: 'invalid',
      body: {},
    })
    expect(changes(world)).toHaveLength(1)
  })

  it('derives the operation from the control identity: the same one names the same operation', async () => {
    const world = createWorld()
    const session = await created(world)
    await rename(world, session, '甲', 'control-7')
    await rename(world, session, '甲', 'control-7')
    await rename(world, session, '乙', 'control-8')
    const operations = world.session.controls
      .calls()
      .filter(call => call.method === 'change')
      .map(call => call.operation)
    expect(operations[0]).toBe(operations[1])
    expect(operations[2]).not.toBe(operations[0])
  })

  it('an unconfirmed commit answers unknown', async () => {
    const world = createWorld()
    const session = await created(world)
    world.session.controls.throwOn('change', new Error('connection lost'))
    expect(await rename(world, session, '名')).toEqual({ outcome: 'unknown' })
  })

  it.each(['invalid', 'conflict', 'not-found'] as const)(
    'Session refusing the commit (%s) is answered as that refusal',
    async kind => {
      const world = createWorld()
      const session = await created(world)
      world.session.controls.failNext({ kind } as never)
      expect(await rename(world, session, '名')).toEqual({ outcome: kind, body: {} })
    },
  )

  it('a login that cannot act for the tenant, or has no login fact, commits nothing', async () => {
    for (const fault of ['denied', 'undescribed'] as const) {
      const world = createWorld()
      const session = await created(world)
      if (fault === 'denied') world.refuseTargets('denied')
      else world.breakFacts('undescribed')
      expect(await rename(world, session, '名')).toEqual({
        outcome: fault === 'denied' ? 'denied' : 'basis-unavailable',
      })
      expect(changes(world)).toEqual([])
    }
  })
})
