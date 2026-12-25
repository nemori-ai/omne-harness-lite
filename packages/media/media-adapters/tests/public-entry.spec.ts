import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/media-adapters')

it('the root entry exports the processor, its name, the media source of Model and the converter category', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'CONVERTER_CATEGORY',
    'REFERENCES_PROCESSOR',
    'converterBodyContract',
    'converterCategoryDisplay',
    'createConverterDefinitions',
    'createLoopMedia',
    'createModelMediaSource',
    'createModelProductStore',
    'createReferencesProcessor',
    'createResultRepresentations',
    'createSoundExtractor',
    'createToolMediaStore',
    'createVideoReader',
    'parseConverterBody',
  ])
})
