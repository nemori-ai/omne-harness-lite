import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/schedule-session')

it('exports the two executors of agent work in a session, the identities they derive and the end they read', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'createExistingSessionExecutor',
    'createNewSessionExecutor',
    'endOf',
    'identitiesOf',
    'issuesText',
  ])
})
