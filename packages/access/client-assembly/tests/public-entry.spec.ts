import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/client-assembly')

it('exports the availability step, the default backoff, the key text, the standings of a protocol and of a need, and the contract of its point', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'CONNECTION_PROTOCOLS_POINT',
    'CONNECTION_SERVER_POINTS',
    'applyFrame',
    'defaultBackoff',
    'keyText',
    'needStanding',
    'protocolStanding',
    'protocolsContract',
    'serverPointsContract',
  ])
})
