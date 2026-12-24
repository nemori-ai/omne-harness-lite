import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/loop-extension-host-local')
const cordisEntry = await import('@omne-harness/loop-extension-host-local/cordis')

it('the root entry exports the views, the publisher of the block, the builtin registry, the implementations, the command host and the settling of left ledgers', () => {
  const root: Record<string, unknown> = rootEntry
  expect(Object.keys(root).sort()).toEqual([
    'createBuiltinExtensions',
    'createCommandHost',
    'createEnabledExtensionsViews',
    'createExtensionImplementations',
    'enabledExtensionsBlock',
    'settleLedgers',
  ])
})

it('the cordis entry exports the host plugin and the contribution of the category', () => {
  const cordis: Record<string, unknown> = cordisEntry
  expect(Object.keys(cordis).sort()).toEqual(['loopExtensionCategoryPlugin', 'loopExtensionPlugin'])
})
