import { HandsLost, type HandStep } from '@omne-harness/computer'
import { describe, expect, it } from 'vitest'
import { helperHands } from '../src/index.ts'
import { played, type Played } from './support.ts'

const WAITS = { stepMs: 200, characterMs: 1, haltMs: 200 }
const save: HandStep = { do: 'key', key: 's', held: ['cmd'], turn: true }
const order = { window: '7', batch: 'b1', number: 0, step: save }

describe('the hands of the helper', () => {
  it('hand a step on as it is and tell what the helper said of it', async () => {
    const asked: object[] = []
    const { helper } = played(ask => {
      asked.push(ask)
      return { answer: ask.do === 'act' ? { kind: 'sent', kept: true } : null }
    })
    const hands = helperHands(helper, WAITS)
    expect(await hands.act(order)).toEqual({ kind: 'sent', kept: true })
    await hands.halt('b1')
    expect(asked).toEqual([
      { ...order, ask: 1, do: 'act' },
      { batch: 'b1', ask: 2, do: 'halt' },
    ])
    await helper.close()
  })

  it.each<[string, Played, boolean]>([
    ['it is gone', 'gone', true],
    ['it is silent about this step alone', 'silent', false],
    ['it failed at it', { failed: 'failed' }, false],
  ])('never say that a step was not done when %s', async (_, how, gone) => {
    let steps = 0
    const { helper } = played(() => {
      steps += 1
      return how
    })
    const lost = await helperHands(helper, WAITS)
      .act(order)
      .catch((error: unknown) => error)
    expect(lost).toBeInstanceOf(HandsLost)
    expect(lost).toMatchObject({ gone })
    expect(steps).toBe(1)
    await helper.close()
  })

  it('wait longer for a longer text', async () => {
    const { helper } = played(() => 'silent')
    const hands = helperHands(helper, { ...WAITS, stepMs: 20 })
    const type: HandStep = {
      do: 'type',
      at: { element: 'e' },
      text: 'x'.repeat(150),
      where: 'all',
      finish: 'stay',
      turn: true,
    }
    const from = performance.now()
    await hands.act({ ...order, step: type }).catch(() => undefined)
    expect(performance.now() - from).toBeGreaterThan(140)
    await helper.close()
  })
})
