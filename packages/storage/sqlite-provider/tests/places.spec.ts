import { describe, expect, it } from 'vitest'
import { Places } from '../src/places.ts'

const of = (domain: string, share = '') => ({ domain, share })

describe('the places of an admission point', () => {
  it('hold a request without a share on its domain alone: the quota of a share does not bound it', () => {
    const places = new Places({ perShare: 1, perDomain: 3, global: 9 })
    places.take(of('d'))
    places.take(of('d'))
    expect(places.fit(of('d'))).toBe('fits')
    places.take(of('d'))
    expect(places.fit(of('d'))).toBe('domain')
  })

  it('hold a named share to its quota, and leave the domain to the other shares', () => {
    const places = new Places({ perShare: 1, perDomain: 3, global: 9 })
    places.take(of('d', 'a'))
    expect(places.fit(of('d', 'a'))).toBe('share')
    expect(places.fit(of('d', 'b'))).toBe('fits')
    expect(places.fit(of('e', 'a'))).toBe('fits')
  })

  it('say global when only the places in all are taken', () => {
    const places = new Places({ perShare: 1, perDomain: 3, global: 2 })
    places.take(of('d', 'a'))
    places.take(of('e', 'b'))
    expect(places.fit(of('f', 'c'))).toBe('global')
    expect(places.fit(of('d', 'a'))).toBe('share')
  })

  it('give back the place of the share, of the domain and in all', () => {
    const places = new Places({ perShare: 1, perDomain: 1, global: 1 })
    const giveBack = places.take(of('d', 'a'))
    expect([places.fit(of('d', 'a')), places.fit(of('d', 'b')), places.fit(of('e', 'b'))]).toEqual([
      'share',
      'domain',
      'global',
    ])
    giveBack()
    expect(places.fit(of('d', 'a'))).toBe('fits')
    places.take(of('e', 'b'))
    expect(places.fit(of('d', 'a'))).toBe('global')
  })
})
