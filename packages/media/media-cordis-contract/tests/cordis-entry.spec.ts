import { expect, it } from 'vitest'
import { Service } from '@deepseek-ai/cordis'
import * as entry from '@omne-harness/media-cordis-contract/cordis'

const services = [
  [entry.MediaService, entry.mediaKey, 'media'],
  [entry.MediaStoresService, entry.mediaStoresKey, 'mediaStores'],
  [entry.MediaIndexService, entry.mediaIndexKey, 'mediaIndex'],
  [entry.MediaImageService, entry.mediaImageKey, 'mediaImage'],
  [entry.MediaEnginesService, entry.mediaEnginesKey, 'mediaEngines'],
  [
    entry.MediaConverterDefinitionsService,
    entry.mediaConverterDefinitionsKey,
    'mediaConverterDefinitions',
  ],
] as const

it('gives the custody, the two points and each port one service identity', () => {
  for (const [service, key, name] of services) {
    expect(key).toBe(name)
    expect(service.provide).toBe(key)
    expect(service.prototype).toBeInstanceOf(Service)
  }
  expect(new Set(services.map(([, key]) => key)).size).toBe(services.length)
  const points = [
    'MEDIA_ENGINES_POINT',
    'MEDIA_STORES_POINT',
    'mediaConvertersPoint',
    'mediaEnginesPlugin',
    'mediaStoresPlugin',
  ]
  expect(Object.keys(entry).filter(name => !points.includes(name))).toHaveLength(
    services.length * 2,
  )
  expect(entry.mediaConvertersPoint.name).toBe('media.converters')
  expect([entry.MEDIA_STORES_POINT, entry.MEDIA_ENGINES_POINT]).toEqual([
    'media.stores',
    'media.engines',
  ])
})
