import { expect, it } from 'vitest'
import type { SessionId, WorkSnapshot } from '@omne-harness/session-contract'
import {
  createWorld,
  DEFINITION,
  fixtureLogin,
  loginIdentity,
  type World,
} from './fixtures/world.ts'

const signal = new AbortController().signal
const ops = (world: World) => world.contribution.operations
const as = <P>(principal: P) => ({ principal, messageId: 'm-1', signal })
const ALICE = fixtureLogin('a')
const BOB = fixtureLogin('b')
const FILE = { workspace: 'wsp_1', instance: 'wsi_1', path: 'src/cart.ts' }

async function created(world: World) {
  const answer = await ops(world)['create-session'](as(world.issue(ALICE)), {
    createCallId: 'create-1',
    definition: DEFINITION,
    purpose: 'hello',
  })
  if (answer.outcome !== 'succeeded') throw new Error(`fixture create answered ${answer.outcome}`)
  return answer.body.session as SessionId
}

const read = (world: World, session: string, file: object = {}, who = ALICE) =>
  ops(world)['read-touched-file'](as(loginIdentity(who)), {
    tenant: ALICE.tenant,
    session,
    ...FILE,
    ...file,
  })

it('tells whether the session touched the file of that instance and whether it works', async () => {
  const world = createWorld()
  const session = await created(world)
  const touchedFiles = [{ kind: 'seen', ...FILE, atMs: 1, version: null, stamp: null }] as const
  const said = async (file?: object) => {
    const answer = await read(world, session, file)
    return answer.outcome === 'succeeded' ? answer.body : answer
  }
  expect(await said()).toEqual({ touched: false, working: false })
  world.holdWork({ ok: { touchedFiles, run: { kind: 'active' } } as unknown as WorkSnapshot })
  expect(await said()).toEqual({ touched: true, working: true })
  for (const other of [{ path: 'src/cart' }, { instance: 'wsi_2' }, { workspace: 'wsp_2' }])
    expect(await said(other)).toEqual({ touched: false, working: true })
  expect(world.openedWorks[0]).toMatchObject({ tenant: ALICE.tenant, session })
})

it('answers another tenant what it answers of a session that is not there', async () => {
  const world = createWorld()
  const session = await created(world)
  const denied = await read(world, session, {}, BOB)
  expect(denied.outcome).toBe('denied')
  expect(await read(world, 'session-x', {}, BOB)).toEqual(denied)
})

it('opens no work for a login that is not admitted, and says it cannot tell where no work can be read', async () => {
  const world = createWorld()
  const session = await created(world)
  await read(world, session, {}, BOB)
  expect(world.openedWorks).toEqual([])
  world.holdWork({ failure: { kind: 'denied', action: 'readWork' } })
  expect((await read(world, session)).outcome).toBe('denied')
  world.remove('openedWork')
  expect((await read(world, session)).outcome).toBe('basis-unavailable')
})
