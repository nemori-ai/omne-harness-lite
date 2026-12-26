import { expect, it } from 'vitest'
import { fillMissing } from '../src/storage.ts'

it('fills only the keys the page has not written, one named __proto__ too', () => {
  const seed = JSON.parse('{"__proto__":"seed","kept":"seed","new":"seed"}') as Record<
    string,
    string
  >
  expect(Object.entries(fillMissing({ kept: 'page' }, seed)).sort()).toEqual([
    ['__proto__', 'seed'],
    ['kept', 'page'],
    ['new', 'seed'],
  ])
})
