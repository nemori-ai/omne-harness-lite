import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/mcp')

it('exports the two factories from the public root', () => {
  const root: Record<string, unknown> = rootEntry
  expect(Object.keys(root).sort()).toEqual(['createInMemoryCatalogStore', 'createMcp'])
  expect(typeof root['createMcp']).toBe('function')
  expect(typeof root['createInMemoryCatalogStore']).toBe('function')
})

it('does not export the aggregates, the gate or the connection table', () => {
  const root: Record<string, unknown> = rootEntry
  for (const internal of [
    'Connection',
    'InFlightCalls',
    'admit',
    'assemble',
    'createConnectionTable',
  ])
    expect(root[internal]).toBeUndefined()
})
