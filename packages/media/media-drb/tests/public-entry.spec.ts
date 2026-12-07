import { expect, it } from 'vitest'

it('exports the constructor of the media object kind and its key', async () => {
  const root = (await import('@omne-harness/media-drb')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['MEDIA_OBJECT_KIND', 'createMediaObjectKind'])
})
