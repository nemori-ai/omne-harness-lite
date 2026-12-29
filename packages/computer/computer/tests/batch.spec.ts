import { describe, expect, it } from 'vitest'
import {
  batchOf,
  stepBatch,
  type BatchEffect,
  type BatchEvent,
  type BatchState,
  type Cut,
  type Outcome,
} from '../src/batch.ts'

const typing = { onUnseen: true, unseenIsFine: true }
const pressing = { onUnseen: false, unseenIsFine: false }
const run = (state: BatchState, events: readonly BatchEvent[]) => {
  const effects: BatchEffect[] = []
  for (const event of events) {
    const next = stepBatch(state, event)
    state = next.state
    effects.push(...next.effects)
  }
  return { state, effects, last: effects.at(-1) }
}
const begin: BatchEvent = { kind: 'begin' }
const said = (step: number, outcome: Outcome): BatchEvent => ({ kind: 'answered', step, outcome })
const cut = (why: Cut): BatchEvent => ({ kind: 'cut', why })
const three = batchOf([typing, typing, pressing])

describe('how far a batch of steps came', () => {
  it('asks for one step after the other and ends when all are done', () => {
    const { effects } = run(three, [begin, said(0, 'done'), said(1, 'done'), said(2, 'done')])
    expect(effects).toEqual([
      { do: 'ask', step: 0 },
      { do: 'ask', step: 1 },
      { do: 'ask', step: 2 },
      { do: 'end', ends: ['done', 'done', 'done'], why: null },
    ])
  })
  it('looks for what came of a step whatever it was, and goes on by what it saw', () => {
    const looking = { onUnseen: true, unseenIsFine: true, looks: true } as const
    const waits = batchOf([pressing, looking, pressing])
    const { effects } = run(waits, [begin, said(0, 'sent'), said(1, 'done')])
    expect(effects.map(effect => ('step' in effect ? effect.step : effect.do))).toEqual([0, 1, 2])
    const late = run(waits, [begin, said(0, 'sent'), said(1, 'refused')])
    expect(late.last).toEqual({ do: 'end', ends: ['sent', 'refused', 'not-done'], why: 'refused' })
  })
  it('goes on writing when nobody saw an effect, but presses nothing on the strength of it', () => {
    const { effects } = run(three, [begin, said(0, 'sent'), said(1, 'sent')])
    expect(effects.at(1)).toEqual({ do: 'ask', step: 1 })
    expect(effects.at(-1)).toEqual({ do: 'end', ends: ['sent', 'sent', 'not-done'], why: 'unseen' })
    const press = run(batchOf([pressing, typing]), [begin, said(0, 'sent')])
    expect(press.last).toMatchObject({ why: 'unseen' })
    expect(run(batchOf([pressing]), [begin, said(0, 'sent')]).last).toMatchObject({ why: null })
  })
  it('presses a key where the pointer was put, by the step before that, and aims at nothing by it', () => {
    const pointing = { ...typing, points: true, aims: true } as const
    const asks = (needs: Parameters<typeof batchOf>[0], ...outcomes: readonly Outcome[]) =>
      run(batchOf(needs), [begin, ...outcomes.map((one, at) => said(at, one))]).effects.flatMap(
        effect => ('step' in effect ? [effect.step] : []),
      )
    expect(asks([pointing, pressing], 'sent')).toEqual([0, 1])
    expect(asks([pressing, pointing, pointing, pressing], 'done', 'sent', 'sent')).toEqual([
      0, 1, 2, 3,
    ])
    expect(asks([typing, pointing, pressing], 'sent', 'sent')).toEqual([0, 1])
    expect(asks([pointing, { ...pressing, aims: true }], 'sent')).toEqual([0])
    expect(asks([pointing, pressing], 'refused')).toEqual([0])
    // It was seen that something came of it, and that is what the key goes by.
    expect(asks([typing, pointing, pressing], 'sent', 'done')).toEqual([0, 1, 2])
  })
  it.each(['refused', 'unknown'] as const)('stops at a step that is %s', outcome => {
    const { last } = run(three, [begin, said(0, outcome)])
    expect(last).toEqual({ do: 'end', ends: [outcome, 'not-done', 'not-done'], why: outcome })
  })
  it('is cut between two steps: what was asked is still answered for, and nothing follows', () => {
    const { state, effects } = run(three, [begin, cut('locked')])
    expect(effects.at(-1)).toEqual({ do: 'halt' })
    expect(run(state, [cut('person')]).effects).toEqual([])
    expect(run(state, [said(0, 'done')]).last).toEqual({
      do: 'end',
      ends: ['done', 'not-done', 'not-done'],
      why: 'locked',
    })
    expect(run(state, [said(0, 'refused')]).last).toMatchObject({ why: 'locked' })
    expect(run(three, [cut('cancelled')]).last).toEqual({
      do: 'end',
      ends: ['not-done', 'not-done', 'not-done'],
      why: 'cancelled',
    })
  })
  it('was not cut when its last step was done all the same', () => {
    expect(run(batchOf([typing]), [begin, cut('locked'), said(0, 'done')]).last).toEqual({
      do: 'end',
      ends: ['done'],
      why: null,
    })
  })
  it('does not know what became of the step it lost the helper in, and says so', () => {
    expect(run(three, [begin, said(0, 'done'), { kind: 'lost' }]).last).toEqual({
      do: 'end',
      ends: ['done', 'unknown', 'not-done'],
      why: 'unknown',
    })
    expect(run(three, [{ kind: 'lost' }]).last).toEqual({
      do: 'end',
      ends: ['not-done', 'not-done', 'not-done'],
      why: 'closed',
    })
  })
  it('listens to no answer it did not wait for, and to nothing once it is over', () => {
    const { state } = run(three, [begin, said(0, 'done')])
    expect(run(state, [said(0, 'refused'), begin]).effects).toEqual([])
    const over = run(three, [begin, said(0, 'unknown')]).state
    expect(run(over, [said(0, 'done'), cut('locked'), { kind: 'lost' }]).effects).toEqual([])
  })
})
