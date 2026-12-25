import { expect, it } from 'vitest'
import { stretchesOf, type Hunk } from '../src/changed-lines.ts'

const span = (start: number, count: number) => ({ start, count })

it('looks at every change once, however many there are', () => {
  let looks = 0
  const hunks = Array.from({ length: 2_000 }, (_, index): Hunk => {
    const hunk = { side: span(2 * index, 1), base: span(2 * index, 1) }
    return new Proxy(hunk, {
      get(target, key) {
        if (key === 'base') looks++
        return Reflect.get(target, key) as unknown
      },
    })
  })
  const stretches = stretchesOf({ hunks, lines: [] }, { hunks: [], lines: [] })
  expect(stretches).toHaveLength(2_000)
  expect(looks).toBeLessThan(10 * hunks.length)
})
