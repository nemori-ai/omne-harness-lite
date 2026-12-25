import { expect, it } from 'vitest'
import * as root from '@omne-harness/credential-place'

it('the public entry gives the reader, the value and the address, the shape, and the Bearer placement', () => {
  expect(Object.keys(root).sort()).toEqual([
    'BEARER',
    'placedValue',
    'placementFaultText',
    'placementFields',
    'readPlacement',
    'withParameter',
  ])
})
