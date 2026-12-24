import { expect, it } from 'vitest'

it('the public entry exports the value parsers, the paths of files, the standing of a relation and the policy', async () => {
  const root = (await import('@omne-harness/workspace-contract')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'CHANGE_BOUNDS',
    'FILE_PAGES',
    'ROOT_PATH',
    'WRITE_BOUNDS',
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
