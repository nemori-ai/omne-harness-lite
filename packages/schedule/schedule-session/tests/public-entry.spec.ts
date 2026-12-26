import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/schedule-session')

it('exports the two executors of agent work in a session and the identities they derive', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'aimOperationOf',
    'createExistingSessionExecutor',
    'createNewSessionExecutor',
    'identitiesOf',
  ])
})
