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

  it('is refused as before when it does not stand, and nothing is kept of it', async () => {
    const w = await withGoal()
    const bad: Proposal = { kind: 'revise', changes: [{ op: 'remove', id: 'A9' }] }
    expect((await propose(w, 'one', bad)).kind).toBe('refused')
    expect(await standing(w)).toEqual([])
  })
})
