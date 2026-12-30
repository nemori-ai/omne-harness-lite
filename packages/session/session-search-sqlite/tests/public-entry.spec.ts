import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/session-search-sqlite')

it('exports what makes the index and what finds by meaning, and nothing of how they store', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual([
    'createSqliteHistoryIndex',
    'createSqliteHistoryMeaning',
    'removeHistoryMeaning',
  ])
})
