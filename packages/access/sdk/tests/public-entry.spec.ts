import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/sdk')
const coreEntry = await import('@omne-harness/sdk/core')

it('exports the client core and the two transports, and nothing else', () => {
  const root = rootEntry as Record<string, unknown>
  const core = coreEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'ClientRequestError',
    'createClient',
    'createHttpProtocolTransport',
    'createInProcessTransport',
  ])
  expect(Object.keys(core).sort()).toEqual(Object.keys(root).sort())
})
