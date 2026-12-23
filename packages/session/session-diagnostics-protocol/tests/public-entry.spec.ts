import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/session-diagnostics-protocol')

it('the root entry exports only the session-diagnostics/v3 contract', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['sessionDiagnosticsProtocol'])
})
