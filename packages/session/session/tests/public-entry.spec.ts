import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/session')

it('the root entry exports the factory, the default scheduling policy, the telemetry facade and its two event definitions, and nothing else at runtime', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'createSessionInstance',
    'createSessionTelemetry',
    'createWorkLines',
    'defaultSchedulingPolicy',
    'sessionDiagnosticEvent',
    'sessionRoundCompleteEvent',
  ])
  expect(typeof root.createSessionInstance).toBe('function')
  expect(typeof root.createSessionTelemetry).toBe('function')
})
