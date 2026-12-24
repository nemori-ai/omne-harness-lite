import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/media-drb')

it('exports the constructor of the media object kind and its key', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['MEDIA_OBJECT_KIND', 'createMediaObjectKind'])
})
