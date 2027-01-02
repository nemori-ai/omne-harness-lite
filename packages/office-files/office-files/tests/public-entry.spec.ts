import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/office-files')

it('gives the reading, the changing, the comparing and the checking of a file and nothing of how a package is taken apart', () => {
  expect(Object.keys(rootEntry).sort()).toEqual([
    'checkOffice',
    'checkedText',
    'compareOffice',
    'editOffice',
    'layoutFaults',
    'pageOf',
    'readOffice',
    'readingText',
    'withCounted',
    'withoutMacros',
    'written',
  ])
})
