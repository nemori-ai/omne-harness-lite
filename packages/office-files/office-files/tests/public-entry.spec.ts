import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/office-files')

it('gives the reading of a file and nothing of how a package is taken apart', () => {
  expect(Object.keys(rootEntry).sort()).toEqual(['pageOf', 'readOffice', 'readingText', 'written'])
})
