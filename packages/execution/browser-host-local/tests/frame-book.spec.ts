import fc from 'fast-check'
import { expect, it } from 'vitest'
import { FrameBook } from '../src/frame-book.ts'

const node = fc.integer({ min: 1, max: 2 ** 32 - 1 })
const frames = fc.uniqueArray(fc.string({ minLength: 1 }), { minLength: 1, maxLength: 5 })

it('finds every node of every document again by its number, and never gives two the same', () => {
  fc.assert(
    fc.property(frames, fc.uniqueArray(node, { minLength: 1, maxLength: 5 }), (names, nodes) => {
      const book = new FrameBook()
      for (const name of names) book.put(name, null)
      const places = [null, ...names].flatMap(frame => nodes.map(node => ({ frame, node })))
      const ids = places.map(place => book.idOf(place.frame, place.node))
      expect(ids.map(id => book.placeOf(id))).toEqual(places)
      expect(new Set(ids).size).toBe(places.length)
      expect(ids.every(Number.isSafeInteger)).toBe(true)
    }),
  )
})

it('numbers the page itself as the page does, and keeps the numbers of a frame seen again', () => {
  const book = new FrameBook()
  expect(book.idOf(null, 7)).toBe(7)
  book.put('outer', null)
  book.put('inner', 'outer')
  const id = book.idOf('inner', 7)
  book.put('outer', null)
  book.put('late', null)
  expect(book.idOf('inner', 7)).toBe(id)
  expect(book.placeOf(id)).toEqual({ frame: 'inner', node: 7 })
})

it('says which document a frame lies in, and the page for one it never saw', () => {
  const book = new FrameBook()
  book.put('outer', null)
  book.put('inner', 'outer')
  expect([book.around('inner'), book.around('outer'), book.around('never')]).toEqual([
    'outer',
    null,
    null,
  ])
})
