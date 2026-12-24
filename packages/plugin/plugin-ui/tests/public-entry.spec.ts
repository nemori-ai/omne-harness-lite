import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/plugin-ui')

it('the root entry exports the loader, the putting of members and the following of the source', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'choiceIn',
    'createLoader',
    'createWear',
    'describedOf',
    'followWanted',
    'handedEntries',
    'installOn',
    'listedOf',
    'runtimeText',
    'wearStep',
  ])
})
