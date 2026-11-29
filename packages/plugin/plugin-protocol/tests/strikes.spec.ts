import { describe, expect, it } from 'vitest'
import {
  STRIKES_START,
  stepStrikes,
  type StrikeEvent,
  type Strikes,
} from '@omne-harness/plugin-protocol'

const counting = (n: number): Strikes => ({ kind: 'counting', n })
const STOPPED: Strikes = { kind: 'stopped' }
const LIMIT = 3

describe('the calls of one plugin failing in a row (T2), at a limit of 3', () => {
  it.each([
    ['below the last, answered', counting(1), 'answered', { state: counting(0), stop: false }],
    ['below the last, failed', counting(1), 'failed', { state: counting(2), stop: false }],
    [
      'below the last, terminated by another',
      counting(1),
      'terminated',
      { state: counting(1), stop: false },
    ],
    [
      'the last before the limit, answered',
      counting(2),
      'answered',
      { state: counting(0), stop: false },
    ],
    ['the last before the limit, failed', counting(2), 'failed', { state: STOPPED, stop: true }],
    [
      'the last before the limit, terminated by another',
      counting(2),
      'terminated',
      { state: counting(2), stop: false },
    ],
    ['stopped, answered', STOPPED, 'answered', 'unreachable'],
    ['stopped, failed', STOPPED, 'failed', 'unreachable'],
    ['stopped, terminated', STOPPED, 'terminated', 'unreachable'],
  ] as const)('%s', (_name, state, event: StrikeEvent, step) => {
    expect(stepStrikes(state, event, LIMIT)).toEqual(step)
  })

  it('starts from nothing, and a limit of one stops at the first failure', () => {
    expect(STRIKES_START).toEqual(counting(0))
    expect(stepStrikes(STRIKES_START, 'failed', 1)).toEqual({ state: STOPPED, stop: true })
  })
})
