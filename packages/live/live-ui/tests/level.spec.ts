import { describe, expect, it } from 'vitest'
import {
  callWord,
  hear,
  levelOf,
  NOT_HEARD,
  SPEAKING_HOLD_MS,
  SPEAKING_LEVEL,
} from '../src/model/level.ts'

const quiet = SPEAKING_LEVEL / 2
const loud = SPEAKING_LEVEL

describe('the word from the levels of the two sides', () => {
  it.each([
    ['nothing metered', [], false, '通话中'],
    ['the microphone metered, quiet', [{ remote: null, local: quiet }], false, '在听'],
    ['the person loud: still listening', [{ remote: null, local: loud }], false, '在听'],
    ['the other side loud', [{ remote: loud, local: quiet }], false, '在说'],
    ['the other side loud, muted', [{ remote: loud, local: 0 }], true, '在说'],
    ['the other side quiet, muted', [{ remote: quiet, local: 0 }], true, '已静音'],
    ['muted, nothing metered', [], true, '已静音'],
  ] as const)('%s', (_name, readings, muted, word) => {
    const heard = readings.reduce((was, levels) => hear(was, levels, 1000), NOT_HEARD)
    expect(callWord(heard, 1000, muted)).toEqual(word)
  })

  it('holds 在说 for the hold after the last loud frame, then listens again', () => {
    const heard = hear(NOT_HEARD, { remote: loud, local: quiet }, 1000)
    expect([
      callWord(heard, 1000 + SPEAKING_HOLD_MS, false),
      callWord(heard, 1000 + SPEAKING_HOLD_MS + 1, false),
    ]).toEqual(['在说', '在听'])
  })

  it('reads a frame as its root mean square', () => {
    expect([levelOf([]), levelOf([0.5, -0.5, 0.5, -0.5]), levelOf([0, 0])]).toEqual([0, 0.5, 0])
  })
})
