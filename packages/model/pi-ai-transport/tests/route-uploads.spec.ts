import { describe, expect, it } from 'vitest'
import { checkConfig, routeFor, type PiRouteUploads } from '../src/config.ts'
import { composeFamilies } from '../src/family-table.ts'
import { network } from './support/exchange.ts'
import { LIMITS } from './support/test-family.ts'

const STORE = {
  url: 'https://rest.fal.ai/storage/upload/initiate?storage_type=fal-cdn-v3',
  hosts: ['fal.media'],
  lifetime: { header: 'x-fal-object-lifecycle', field: 'expiration_duration_seconds' },
}

function checked(uploads: unknown) {
  const resources = network(Buffer.from(''))
  try {
    return checkConfig({
      now: () => 0,
      network: resources.handle,
      families: composeFamilies([]),
      routes: {
        fal: {
          endpoints: { queue: { url: 'https://queue.fal.run/', endMarker: null } },
          accounting: { place: 'fal', costUnit: 'usd' },
          auth: { kind: 'key', item: 'apiKey' },
          ...(uploads === undefined ? {} : { uploads: uploads as PiRouteUploads }),
        },
      },
      credential: { read: () => undefined },
      limits: LIMITS,
    })
  } finally {
    void resources.close()
  }
}

describe('the upload store of a route', () => {
  it('is an https address without credentials or fragment, with a header and a field for the lifetime', () => {
    for (const url of [
      'http://rest.fal.ai/storage/upload/initiate',
      'https://user@rest.fal.ai/storage/upload/initiate',
      'https://:pw@rest.fal.ai/storage/upload/initiate',
      'https://rest.fal.ai/storage/upload/initiate#here',
      'not a url',
    ])
      expect(() => checked({ ...STORE, url })).toThrow(RangeError)
    for (const lifetime of [
      { header: 'X-Upper', field: 'f' },
      { header: '1-lifecycle', field: 'f' },
      { header: 'x_lifecycle', field: 'f' },
      { header: `x${'-'.repeat(64)}`, field: 'f' },
      { header: 'x-fal-object-lifecycle', field: '' },
      { field: 'f' },
      { header: 'x-fal-object-lifecycle' },
      null,
    ])
      expect(() => checked({ ...STORE, lifetime })).toThrow(RangeError)
    expect(() => checked({ ...STORE, hosts: ['fal'] })).toThrow(RangeError)
  })

  it('goes with every route the provider gives, read as stated, and with none when the provider states none', () => {
    const fal = checked(STORE).routes.get('fal')
    if (fal === undefined) throw new Error('no route')
    expect(fal.uploads).toEqual({
      url: new URL(STORE.url),
      hosts: ['fal.media'],
      lifetime: STORE.lifetime,
    })
    expect(routeFor(fal, 'queue')?.uploads).toEqual(fal.uploads)
    const bare = checked(undefined).routes.get('fal')
    if (bare === undefined) throw new Error('no route')
    expect(bare).not.toHaveProperty('uploads')
    expect(routeFor(bare, 'queue')).not.toHaveProperty('uploads')
  })
})
