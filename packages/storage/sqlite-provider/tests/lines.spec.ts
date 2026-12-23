import fc from 'fast-check'
import { expect, it } from 'vitest'
import { linesOf } from '../src/lines.ts'

const text = fc.string({ unit: fc.constantFrom('a', '界', '\n') })

it('gives the whole lines of a text, however it is cut into pieces, and keeps what has no end yet', () => {
  fc.assert(
    fc.property(fc.array(text), pieces => {
      const given: string[] = []
      pieces.forEach(linesOf(line => given.push(line)))
      const whole = pieces.join('').split('\n').slice(0, -1)
      expect(given).toEqual(whole.filter(line => line !== ''))
    }),
  )
})
