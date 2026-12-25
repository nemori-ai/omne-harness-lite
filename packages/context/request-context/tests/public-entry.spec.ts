import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/request-context')

it('the root entry exports the factories and the initial values of the default strategies', () => {
  const root = rootEntry as Record<string, unknown>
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
