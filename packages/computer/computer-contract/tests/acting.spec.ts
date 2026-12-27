import { expect, it } from 'vitest'
import { spotsOf, type ActStep } from '../src/index.ts'

it.each<[string, ActStep, readonly unknown[]]>([
  ['a click', { do: 'click', on: 'a', times: 1, held: [] }, ['a']],
  ['a drag', { do: 'drag', from: 'a', to: [1, 2] }, ['a', [1, 2]]],
  ['a stroke', { do: 'drag', from: 'a', to: 'b', via: [[3, 4]] }, ['a', 'b', [3, 4]]],
  ['a scroll of the whole', { do: 'scroll', on: null, by: 'down', pages: 1 }, []],
  ['a key', { do: 'press', key: 'a', held: [] }, []],
])('%s touches the places it names, those on the way last', (_, step, spots) => {
  expect(spotsOf(step)).toEqual(spots)
})
