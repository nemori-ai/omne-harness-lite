import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/media-ui')
const cordisEntry = await import('@omne-harness/media-ui/cordis')

it('the root entry exports the views and the models, and no Cordis binding', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'AttachmentTray',
    'AttachmentTrayView',
    'IMAGE_TYPES',
    'MEDIA_BLOCKS',
    'readWhole',
    'uploadMedium',
  ])
})

it('the ./cordis entry exports the module factory, its parts and the keys of its picture intake and its file sources only', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual([
    'createMediaUiModule',
    'mediaFileSourcesKey',
    'mediaParts',
    'mediaPictureIntakeKey',
  ])
  expect(cordis['mediaPictureIntakeKey']).toBe('media.picture-intake')
  expect(cordis['mediaFileSourcesKey']).toBe('media.file-sources')
  const made = (cordis['createMediaUiModule'] as () => unknown)()
  expect(made).toMatchObject({ name: 'media-ui' })
})
