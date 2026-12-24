import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/session-search-sqlite')

it('exports the factory of the index and nothing of how it stores', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['createSqliteHistoryIndex'])
})
