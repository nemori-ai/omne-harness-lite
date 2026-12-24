import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/session-diagnostics-access')

it('the root entry exports only the contribution factory', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['createSessionDiagnosticsContribution'])
})
