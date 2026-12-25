import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/workspace-contract')

it('the public entry exports the value parsers, the paths of files, the standing of a relation and the policy', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'FILE_PAGES',
    'ROOT_PATH',
    'decide',
    'govern',
    'instanceId',
    'loadBasis',
    'operationId',
    'pathBelow',
    'pathSegments',
    'reason',
    'relativePath',
    'standingOf',
    'typeName',
  ])
})
