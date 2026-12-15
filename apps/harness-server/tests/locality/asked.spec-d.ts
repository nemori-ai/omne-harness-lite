import { describe, expectTypeOf, it } from 'vitest'
import { matchAsked, type Asked } from '../../src/locality/index.ts'

describe('Asked<T> exhaustiveness', () => {
  it('matches all four variants and requires every arm', () => {
    const sample = { kind: 'absent' } as Asked<number>
    const out = matchAsked(sample, {
      answered: value => `ok:${String(value)}`,
      absent: () => 'none',
      unavailable: diagnostic => `down:${diagnostic}`,
      unknown: diagnostic => `unknown:${diagnostic ?? ''}`,
    })
    expectTypeOf(out).toEqualTypeOf<string>()

    // @ts-expect-error missing `unknown` arm must be a type error (W3-2)
    matchAsked(sample, {
      answered: value => value,
      absent: () => 0,
      unavailable: () => -1,
    })

    // @ts-expect-error missing `unavailable` arm must be a type error (W3-2)
    matchAsked(sample, {
      answered: value => value,
      absent: () => 0,
      unknown: () => -1,
    })
  })
})
