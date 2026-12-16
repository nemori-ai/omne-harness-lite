import { expect, it } from 'vitest'

it('the root entry exports the views, the publisher of the block, the builtin registry, the implementations, the command host and the settling of left ledgers', async () => {
  const root: Record<string, unknown> = await import('@omne-harness/loop-extension-host-local')
  expect(Object.keys(root).sort()).toEqual([
    'createBuiltinExtensions',
    'createCommandHost',
    'createEnabledExtensionsViews',
    'createExtensionImplementations',
    'enabledExtensionsBlock',
    'settleLedgers',
  ])
})

it('the cordis entry exports the host plugin and the contribution of the category', async () => {
  const cordis: Record<string, unknown> =
    await import('@omne-harness/loop-extension-host-local/cordis')
  expect(Object.keys(cordis).sort()).toEqual(['loopExtensionCategoryPlugin', 'loopExtensionPlugin'])
})
