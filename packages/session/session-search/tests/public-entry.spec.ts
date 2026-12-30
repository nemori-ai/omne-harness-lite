import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/session-search')
const testingEntry = await import('@omne-harness/session-search/testing')

it('exports the query compiler, the text rules, the plan reference and the hit', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'ANY',
    'BLOCK_SEPARATOR',
    'DEFAULT_SEARCH_KINDS',
    'EXTRACTION_VERSION',
    'MODEL_MARKER',
    'SEARCHABLE_KINDS',
    'SEARCH_PARTS',
    'SNIPPET_CONTEXT',
    'SNIPPET_MATCH',
    'SNIPPET_WIDE',
    'compileQuery',
    'createHistoryFollower',
    'createHistorySearch',
    'createJudge',
    'createJudges',
    'createSearchMemo',
    'documentOf',
    'documentRow',
    'foldText',
    'followSession',
    'followTenant',
    'isSearchableKind',
    'judgeWith',
    'kindMarker',
    'parseCursor',
    'partMarker',
    'planAdmits',
    'queryDigest',
    'rereadBy',
    'rereadingOf',
    'rewordedBy',
    'rewordingOf',
    'searchHistory',
    'snippetOf',
    'weightOf',
  ])
})

it('exports the doubles of its two ports from the testing entry only', () => {
  const testing = testingEntry as Record<string, unknown>
  expect(Object.keys(testing).sort()).toEqual([
    'ALPHABET',
    'createMemoryIndex',
    'createMemoryLog',
    'indexThrough',
    'random',
    'randomCommit',
    'randomQuery',
    'randomText',
    'testEntry',
    'tree',
  ])
})
