import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/assets-tools')

it('the root entry exports the tool module, its parts and the call source', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'answerExtensions',
    'askExtensions',
    'attachExtensionsSource',
    'attachReleaseSource',
    'createExtensionsAuthor',
    'extensionsAdoption',
    'extensionsCommandNames',
    'extensionsContract',
    'extensionsExecutor',
    'extensionsParameterCodec',
    'extensionsSourceOf',
    'extensionsToolModule',
    'heldPackage',
  ])
})
