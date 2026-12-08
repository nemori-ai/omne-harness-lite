import { describe, expect, it } from 'vitest'
import {
  callWord,
  FULL_LEVEL,
  hear,
  levelOf,
  NOT_HEARD,
  reach,
  shownLevel,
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

describe('how far the mark reaches', () => {
  it.each([
    ['nothing read', null, 0],
    ['silence', 0, 0],
    ['a level below zero', -0.1, 0],
    ['not a number', Number.NaN, 0],
    ['a sixteenth of full', FULL_LEVEL / 16, 0.25],
    ['a quarter of full', FULL_LEVEL / 4, 0.5],
    ['full', FULL_LEVEL, 1],
    ['past full', FULL_LEVEL * 4, 1],
  ] as const)('%s', (_name, level, reached) => {
    expect(reach(level)).toEqual(reached)
  })

  it.each([
    ['在说 follows the other side', '在说', 1],
    ['在听 follows the person', '在听', 0.5],
    ['已静音 shows nothing', '已静音', 0],
    ['通话中 shows nothing', '通话中', 0],
  ] as const)('%s', (_name, word, reached) => {
    expect(shownLevel(word, { remote: FULL_LEVEL, local: FULL_LEVEL / 4 })).toEqual(reached)
  })
})
