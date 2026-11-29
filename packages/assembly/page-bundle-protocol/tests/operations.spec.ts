import { describe, expect, it } from 'vitest'
import { pageBundlesProtocol } from '@omne-harness/page-bundle-protocol'

describe('page-bundles/v1', () => {
  it('is page-bundles major 1 with list and read-file and no observation', () => {
    expect(pageBundlesProtocol.name).toBe('page-bundles')
    expect(pageBundlesProtocol.major).toBe(1)
    expect(Object.keys(pageBundlesProtocol.operations)).toEqual(['list', 'read-file'])
    expect(Object.keys(pageBundlesProtocol.observations)).toEqual([])
  })

  it.each(['list', 'read-file'] as const)(
    '%s is a login read of the small limit that is no business access',
    name => {
      const operation = pageBundlesProtocol.operations[name]
      expect({
        identity: operation.identity,
        effect: operation.effect,
        limit: operation.limit,
      }).toEqual({ identity: 'login', effect: 'read', limit: 'small' })
      expect('countsAsAccess' in operation).toBe(false)
    },
  )

  it('list answers what is supplied or that the basis is not there; read-file also not-found and limited', () => {
    const outcomes = (name: 'list' | 'read-file') =>
      Object.keys(pageBundlesProtocol.operations[name].outcomes).sort()
    expect(outcomes('list')).toEqual(
      ['basis-unavailable', 'denied', 'protocol-rejected', 'succeeded'].sort(),
    )
    expect(outcomes('read-file')).toEqual(
      [
        'basis-unavailable',
        'denied',
        'limited',
        'not-found',
        'protocol-rejected',
        'succeeded',
      ].sort(),
    )
  })
})
