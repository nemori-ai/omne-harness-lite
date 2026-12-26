import { expect, it } from 'vitest'
import * as entry from '../src/index.ts'

it('offers who watches, and what each of them is told next', () => {
  expect(Object.keys(entry).sort()).toEqual([
    'NOBODY',
    'PICTURES_AHEAD',
    'comes',
    'leaves',
    'takes',
    'tells',
  ])
})
