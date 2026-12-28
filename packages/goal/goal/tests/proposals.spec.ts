import type { Proposal } from '@omne-harness/goal-contract'
import { describe, expect, it } from 'vitest'
import { ADD_RULE, KEY, OWNER, SESSION, SET, TENANT, value, world } from './world.ts'

type World = ReturnType<typeof world>
const asks = (card: string) => ({ card, reference: `ref/${card}` })
const propose = (w: World, card: string, proposal: Proposal = ADD_RULE) =>
  w.goals.propose(OWNER, { session: SESSION, proposal, asks: asks(card) })
const standing = async (w: World) => {
  const read = await w.store.latest(TENANT, KEY)
  return read.kind === 'read' ? (read.value?.proposals ?? []).map(({ card }) => card) : null
}
async function withGoal(): Promise<World> {
  const w = world()
  value(await w.goals.write(OWNER, w.direct()))
  return w
}

describe('a proposal whose card is still up', () => {
  it('is left alone while what it was made on stands', async () => {
    const w = await withGoal()
    value(await propose(w, 'one'))
    await w.goals.reconcile(TENANT)
    expect([w.cards.closed, await standing(w)]).toEqual([[], ['one']])
  })

  it('is closed when the goal settles', async () => {
    const w = await withGoal()
    value(await propose(w, 'one'))
    value(await w.goals.command(OWNER, { session: SESSION, command: { kind: 'cancel' } }))
    expect([w.cards.closed, await standing(w)]).toEqual([['ref/one'], []])
  })

  it('is not closed by a pause: the same goal still stands', async () => {
    const w = await withGoal()
    value(await propose(w, 'one'))
    value(await w.goals.command(OWNER, { session: SESSION, command: { kind: 'pause' } }))
    expect(w.cards.closed).toEqual([])
  })

  it('is closed when another one is confirmed, and the one confirmed is not', async () => {
    const w = await withGoal()
    value(await propose(w, 'one'))
    value(await propose(w, 'two'))
    await w.answered('two', ADD_RULE)
    value(await w.goals.confirm(OWNER, { session: SESSION, card: 'two', proposal: ADD_RULE }))
    expect([w.cards.closed, await standing(w)]).toEqual([['ref/one'], []])
  })

  it('that would set a goal is closed when somebody else sets the next one', async () => {
    const w = await withGoal()
    value(await w.goals.command(OWNER, { session: SESSION, command: { kind: 'cancel' } }))
    value(await propose(w, 'one', SET))
    value(await w.goals.write(OWNER, w.direct({ operation: 'op-2' })))
    expect([w.cards.closed, await standing(w)]).toEqual([['ref/one'], []])
    // The one that settled keeps none of it, so nothing is closed again and again for it.
    await w.goals.reconcile(TENANT)
    expect(w.cards.closed).toEqual(['ref/one'])
  })

  it('that cannot be closed now stays owed, and the reconcile closes it once', async () => {
    const w = await withGoal()
    value(await propose(w, 'one'))
    w.cards.closable(false)
    const settled = value(
      await w.goals.command(OWNER, { session: SESSION, command: { kind: 'cancel' } }),
    )
    expect(settled?.state.status).toBe('settled')
    expect(w.hinted).toContain(TENANT)
    expect(await standing(w)).toEqual(['one'])
    w.cards.closable(true)
    await w.goals.reconcile(TENANT)
    await w.goals.reconcile(TENANT)
    expect([w.cards.closed, await standing(w)]).toEqual([['ref/one'], []])
  })

  it('is forgotten when closed, and wakes nobody, while another that failed to close stays owed', async () => {
    const w = world(undefined, { told: async () => ({ kind: 'taken' }) })
    value(await w.goals.write(OWNER, w.direct()))
    value(await propose(w, 'one'))
    value(await propose(w, 'two'))
    const closed: string[] = []
    let broken = true
    Object.assign(w.cards, {
      close: async (_tenant: string, _session: string, reference: string) => {
        if (broken && reference === 'ref/two') throw new Error('its owner is away')
        closed.push(reference)
        return 'closed'
      },
    })
    value(await w.goals.command(OWNER, { session: SESSION, command: { kind: 'cancel' } }))
    expect([closed, await standing(w)]).toEqual([['ref/one'], ['two']])
    w.hinted.length = 0
    await w.goals.reconcile(TENANT)
    expect(w.hinted).toEqual([TENANT])
    broken = false
    w.hinted.length = 0
    await w.goals.reconcile(TENANT)
    expect([closed, await standing(w), w.hinted]).toEqual([['ref/one', 'ref/two'], [], []])
  })

  it('stays owed where forgetting it is not saved, and what was asked still stands', async () => {
    let away = false
    const w = world(store => ({
      ...store,
      commit: async (tenant, input) =>
        away && input.next.proposals.length === 0
          ? { kind: 'unavailable' }
          : store.commit(tenant, input),
    }))
    value(await w.goals.write(OWNER, w.direct()))
    value(await propose(w, 'one'))
    away = true
    const settled = value(
      await w.goals.command(OWNER, { session: SESSION, command: { kind: 'cancel' } }),
    )
    expect([settled?.state.status, await standing(w)]).toEqual(['settled', ['one']])
    away = false
    await w.goals.reconcile(TENANT)
    expect(await standing(w)).toEqual([])
  })

  it('is kept once, however often its call puts it up', async () => {
    const w = await withGoal()
    value(await propose(w, 'one'))
    value(await propose(w, 'one'))
    expect(await standing(w)).toEqual(['one'])
  })

  it('that would set the first goal is described, and no goal comes of it', async () => {
    const w = world()
    expect(value(await propose(w, 'one', SET)).digest).toEqual(expect.any(String))
    expect(await standing(w)).toEqual([])
  })

  it('is refused as before when it does not stand, and nothing is kept of it', async () => {
    const w = await withGoal()
    const bad: Proposal = { kind: 'revise', changes: [{ op: 'remove', id: 'A9' }] }
    expect((await propose(w, 'one', bad)).kind).toBe('refused')
    expect(await standing(w)).toEqual([])
  })
})
