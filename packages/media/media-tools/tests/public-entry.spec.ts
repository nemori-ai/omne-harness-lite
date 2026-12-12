import { expect, it } from 'vitest'

it('the root entry exports the tool module, its author, the port and the adoption', async () => {
  const root = (await import('@omne-harness/media-tools')) as Record<string, unknown>
  expect(Object.keys(root).toSorted()).toEqual([
    'VIDEO',
    'attachVideo',
    'createVideoAuthor',
    'videoAdoption',
    'videoOf',
    'videoToolModule',
  ])
})
