import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/media-protocol')

it('the root entry exports the media/v1 contract and how a reference is written as text', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'CONVERTER_CHOICES_FORMAT',
    'CONVERTER_KIND_FACT',
    'mediaProtocol',
    'readReferenceText',
    'referenceText',
  ])
})
