import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/slash-command-contract')

const PUBLIC = [
  'ENTRY_SOURCES_POINT',
  'NAME_MAX',
  'RESERVED_SPACE',
  'TIERS',
  'accept',
  'acceptCandidate',
  'argumentAt',
  'argumentBlock',
  'argumentCompletion',
  'askingAt',
  'assistOf',
  'codeMask',
  'complete',
  'composing',
  'createComposer',
  'fullName',
  'indexOf',
  'isFullName',
  'isName',
  'judge',
  'judgeListing',
  'known',
  'listed',
  'literal',
  'lookupOf',
  'moved',
  'offeredTo',
  'picked',
  'placeOf',
  'pressed',
  'rankCandidates',
  'rankOf',
  'recognize',
  'sameView',
  'search',
  'shortAt',
  'splitArguments',
  'start',
  'tierOf',
  'typed',
  'typing',
  'unescape',
  'viewOf',
]

it('the public entry is the recognition, the sender view, the completion, the composer and the source shapes, and nothing that knows a source', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(PUBLIC)
})
