import { describe, expect, it } from 'vitest'
import type { SessionId } from '@omne-harness/session-contract'
import {
  DEFINITION,
  SESSION_DEFINITION,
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

const select = (world: World, session: string, loop: string | null, controlId = 'control-1') =>
  ops(world)['select-loop'](as(loginIdentity(ALICE)), {
    tenant: ALICE.tenant,
    session,
    controlId,
    loop,
  })

const HELD = { kind: 'read', definition: SESSION_DEFINITION } as const

const changes = (world: World) =>
  world.session.controls.calls().filter(call => call.method === 'change')

describe('select-loop', () => {
  it('commits a name the tenant can select, as the login that chose it', async () => {
    const world = createWorld()
    const session = await created(world)
    expect(await select(world, session, 'careful')).toEqual({
      outcome: 'succeeded',
      body: { controlId: 'control-1', loop: 'careful' },
    })
    expect(world.loops.calls().map(({ name, definition }) => ({ name, definition }))).toEqual([
      { name: 'careful', definition: SESSION_DEFINITION },
    ])
    const [change] = changes(world)
    expect(change?.input).toMatchObject({
      kind: 'loop',
      name: 'careful',
      authorization: { owner: 'login-entry' },
    })
  })

  it.each(['unknown-name', 'disabled', 'not-allowed', 'unfit'] as const)(
    'a name the session cannot select (%s) is refused with the reason, and nothing changes',
    async reason => {
      const world = createWorld()
      const session = await created(world)
      world.loops.answer({ kind: 'refused', reason, detail: 'held twice' })
      expect(await select(world, session, 'careful')).toEqual({
        outcome: 'invalid',
        body: {
          reason: reason === 'unknown-name' ? reason : 'disabled',
          detail: 'held twice',
          refusal: reason,
        },
      })
      expect(changes(world)).toEqual([])
    },
  )

  it('cannot check the name: answers the basis unavailable, and nothing changes', async () => {
    for (const fault of ['unavailable', 'throw', 'removed'] as const) {
      const world = createWorld()
      const session = await created(world)
      if (fault === 'removed') world.remove('loopTargets')
      else world.loops.answer(fault === 'throw' ? 'throw' : { kind: 'unavailable' })
      expect(await select(world, session, 'careful')).toEqual({ outcome: 'basis-unavailable' })
      expect(changes(world)).toEqual([])
    }
  })

  it('default clears the selection without asking about any name', async () => {
    const world = createWorld()
    const session = await created(world)
    world.loopReads.answer({ ...HELD, loop: 'careful', selected: 'named', revision: '4' })
    expect(await select(world, session, null)).toEqual({
      outcome: 'succeeded',
      body: { controlId: 'control-1', loop: null },
    })
    expect(world.loops.calls()).toEqual([])
    expect(changes(world)[0]?.input).toMatchObject({ kind: 'loop', name: null })
  })

  it('the selection it already has commits nothing; the same control identity recalls its commit', async () => {
    const world = createWorld()
    const session = await created(world)
    world.loopReads.answer({ ...HELD, loop: 'careful', selected: 'named', revision: '4' })
    expect(await select(world, session, 'careful', 'control-2')).toEqual({
      outcome: 'no-change',
      body: { loop: 'careful' },
    })
    expect(changes(world)).toEqual([])
    world.loopReads.answer({ ...HELD, loop: null, selected: 'none', revision: '4' })
    await select(world, session, 'careful', 'control-3')
    world.loopReads.answer({ ...HELD, loop: 'careful', selected: 'named', revision: '5' })
    expect(await select(world, session, 'careful', 'control-3')).toEqual({
      outcome: 'succeeded',
      body: { controlId: 'control-3', loop: 'careful' },
    })
    expect(changes(world)).toHaveLength(1)
  })

  it('reads a call record through the contribution: an entry of the session that is no record is not found (C408)', async () => {
    const world = createWorld()
    const session = await created(world)
    expect(
      await ops(world)['read-call-record'](as(loginIdentity(ALICE)), {
        tenant: ALICE.tenant,
        session,
        entry: '1',
      }),
    ).toEqual({ outcome: 'not-found', body: {} })
  })

  it('cannot read the selection: answers the basis unavailable before anything else', async () => {
    for (const fault of ['unavailable', 'throw', 'removed'] as const) {
      const world = createWorld()
      const session = await created(world)
      if (fault === 'removed') world.remove('loopSelections')
      else world.loopReads.answer(fault === 'throw' ? 'throw' : { kind: 'unavailable' })
      expect(await select(world, session, 'careful')).toEqual({ outcome: 'basis-unavailable' })
      expect(world.loops.calls()).toEqual([])
      expect(changes(world)).toEqual([])
    }
  })

  it('an unconfirmed commit answers unknown', async () => {
    const world = createWorld()
    const session = await created(world)
    world.session.controls.throwOn('change', new Error('connection lost'))
    expect(await select(world, session, 'careful')).toEqual({ outcome: 'unknown' })
  })

  it.each(['archived', 'frozen'] as const)(
    'Session refusing the commit (%s) is answered as that refusal',
    async kind => {
      const world = createWorld()
      const session = await created(world)
      world.session.controls.failNext({ kind } as never)
      expect(await select(world, session, 'careful')).toEqual({ outcome: kind, body: {} })
    },
  )

  it('a login that cannot act for the tenant, or has no login fact, is answered before any read', async () => {
    for (const fault of ['denied', 'undescribed'] as const) {
      const world = createWorld()
      const session = await created(world)
      if (fault === 'denied') world.refuseTargets('denied')
      else world.breakFacts('undescribed')
      expect(await select(world, session, 'careful')).toEqual({
        outcome: fault === 'denied' ? 'denied' : 'basis-unavailable',
      })
      expect(world.loopReads.calls()).toEqual([])
      expect(changes(world)).toEqual([])
    }
  })

  it('the selection it already has: a recall that cannot be read or is refused is passed on', async () => {
    const world = createWorld()
    const session = await created(world)
    world.loopReads.answer({ ...HELD, loop: 'careful', selected: 'named', revision: '4' })
    world.session.controls.failQueryWith({ kind: 'archived' })
    expect(await select(world, session, 'careful')).toEqual({ outcome: 'archived', body: {} })
    world.session.controls.failQueryWith(undefined)
    world.session.controls.throwOn('queryOperation', new Error('connection lost'))
    expect(await select(world, session, 'careful')).toEqual({ outcome: 'basis-unavailable' })
    expect(changes(world)).toEqual([])
  })

  it('a session the login cannot reach is refused by its read, before any name is asked', async () => {
    const world = createWorld()
    await created(world)
    world.loopReads.answer({ kind: 'refused', failure: { kind: 'denied', action: 'read' } })
    expect((await select(world, 'no-such-session', 'careful')).outcome).toBe('denied')
    expect(world.loops.calls()).toEqual([])
    expect(changes(world)).toEqual([])
  })
})

describe('read-loop-selection', () => {
  const read = (world: World, session: string) =>
    ops(world)['read-loop-selection'](as(loginIdentity(ALICE)), { tenant: ALICE.tenant, session })

  it('answers the selected name, or none, and which kind it is, with the revision it was read at', async () => {
    const world = createWorld()
    const session = await created(world)
    expect(await read(world, session)).toEqual({
      outcome: 'succeeded',
      body: { loop: null, selected: 'none', revision: '1' },
    })
    world.loopReads.answer({ ...HELD, loop: 'careful', selected: 'named', revision: '9' })
    expect(await read(world, session)).toEqual({
      outcome: 'succeeded',
      body: { loop: 'careful', selected: 'named', revision: '9' },
    })
  })

  it('says a graph handed in when the session was created is one, not a name (C408)', async () => {
    const world = createWorld()
    const session = await created(world)
    world.loopReads.answer({ ...HELD, loop: 'sha256:1', selected: 'graph', revision: '2' })
    expect(await read(world, session)).toEqual({
      outcome: 'succeeded',
      body: { loop: 'sha256:1', selected: 'graph', revision: '2' },
    })
  })

  it('cannot read: answers the basis unavailable; a refusal of the session is passed on', async () => {
    const world = createWorld()
    const session = await created(world)
    world.loopReads.answer('throw')
    expect(await read(world, session)).toEqual({ outcome: 'basis-unavailable' })
    world.loopReads.answer({ kind: 'refused', failure: { kind: 'not-found' } as never })
    expect((await read(world, session)).outcome).toBe('not-found')
  })

  it('a login that cannot act for the tenant is refused before the selection is read', async () => {
    const world = createWorld()
    const session = await created(world)
    world.refuseTargets('denied')
    expect(await read(world, session)).toEqual({ outcome: 'denied' })
    expect(world.loopReads.calls()).toEqual([])
  })
})
