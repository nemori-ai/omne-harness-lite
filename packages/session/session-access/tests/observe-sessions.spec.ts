import { expect, it } from 'vitest'
import { createWorld, fixtureLogin, loginIdentity, type World } from './fixtures/world.ts'

const ALICE = fixtureLogin('a')

async function opened(world: World) {
  const controller = new AbortController()
  const answer = await world.contribution.observations['observe-sessions'](
    { principal: loginIdentity(ALICE), messageId: 'm-1', signal: controller.signal } as never,
    { tenant: ALICE.tenant },
  )
  return { answer, controller }
}

it('says on opening, and once for each run of changes, that the list of the tenant changed', async () => {
  const world = createWorld()
  const { answer, controller } = await opened(world)
  if (answer.outcome !== 'succeeded') throw new Error(answer.outcome)
  const { frames } = answer
  expect(await frames.next()).toEqual({ done: false, value: { kind: 'changed' } })
  expect(world.observedLists()).toEqual([ALICE.tenantText])
  world.listChanged(ALICE.tenantText)
  world.listChanged(ALICE.tenantText)
  expect(await frames.next()).toEqual({ done: false, value: { kind: 'changed' } })
  const next = frames.next()
  controller.abort()
  expect((await next).done).toBe(true)
  expect(world.observedLists()).toEqual([])
})

it('a login that cannot act for the tenant observes nothing', async () => {
  const world = createWorld()
  world.refuseTargets('denied')
  expect((await opened(world)).answer).toEqual({ outcome: 'denied' })
  expect(world.observedLists()).toEqual([])
})

it('without a source of changes the observation is not there now', async () => {
  const world = createWorld()
  world.remove('listChanges')
  expect((await opened(world)).answer).toEqual({ outcome: 'basis-unavailable' })
})
