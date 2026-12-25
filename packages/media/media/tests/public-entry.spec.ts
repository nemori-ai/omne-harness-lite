import { expect, it } from 'vitest'
import { createMedia } from '@omne-harness/media'
import {
  createMemoryByteStore,
  createMemoryMediaIndex,
  detectBySignature,
} from '@omne-harness/media-contract/testing'
import { CONFIG, T1, fakeImage } from './world.ts'

const rootEntry = await import('@omne-harness/media')

it('exports the factory of the core', () => {
  const entry = rootEntry as Record<string, unknown>
  expect(Object.keys(entry).sort()).toEqual(['createEngineRegistry', 'createMedia'])
})

it('answers unavailable while the store new objects go to is not there', async () => {
  const media = createMedia({
    stores: [createMemoryByteStore()],
    writeTo: 'elsewhere',
    index: createMemoryMediaIndex(),
    image: fakeImage().codec,
    detect: detectBySignature,
    clock: { now: () => '2026-10-19T00:00:00.000Z' },
    timer: { after: () => () => undefined },
    maintenance: () => undefined,
    definitions: () => null,
    engines: () => null,
    newKey: () => '0'.repeat(32),
    config: CONFIG,
  })
  const begun = await media.uploads.begin({
    tenant: T1,
    upload: 'upload-0001',
    mediaType: 'image/png',
    bytes: 16,
  })
  expect(begun).toEqual({ failure: { kind: 'unavailable', dependency: 'store' } })
})
