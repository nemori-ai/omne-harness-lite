import { describe, expect, it } from 'vitest'
import { voidCause } from '../src/engine/call-life.ts'

describe('what a call left without an answer is voided as', () => {
  it.each([
    ['model', 'lost', 'lost'],
    ['model', 'not-taken', 'not-accepted'],
    ['model', 'refused', null],
    ['tool', 'refused', 'not-accepted'],
    ['tool', 'lost', null],
    ['tool', 'not-taken', null],
    [null, 'refused', null],
    [null, 'lost', null],
    [null, 'not-taken', null],
  ] as const)('a %s intent whose call was %s: %s', (intent, why, cause) => {
    expect(voidCause(intent, why)).toBe(cause)
  })
})
