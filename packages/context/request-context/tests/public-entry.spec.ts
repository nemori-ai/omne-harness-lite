import { expect, it } from 'vitest'

it('the root entry exports the factories and the initial values of the default strategies', async () => {
  const root = (await import('@omne-harness/request-context')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'DEFAULT_COMPACTION_POLICY',
    'DEFAULT_REPRESENTATION_CONFIG',
    'DEFAULT_REWRITE_LINE',
    'LEAST_SHARE_PERCENT',
    'createContextSourceRegistry',
    'createDefaultCompactionPolicy',
    'createDefaultRepresentationPolicy',
    'rewriteItems',
    'rewriteLineOf',
    'rewriteSettings',
  ])
})
