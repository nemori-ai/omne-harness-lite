import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/text-search')

it('exports the text search functions and nothing else', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'buildCorpus',
    'decodeCursor',
    'encodeCursor',
    'foldName',
    'nameMatching',
    'nameTerms',
    'rank',
    'tokenize',
  ])
})
