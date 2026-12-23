import { expect, it } from 'vitest'

it('root entry exports the pure functions that have landed', async () => {
  const root = (await import('@omne-harness/session-adapters')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'EARLIER_SESSION_WORKING_DIRECTORIES',
    'SESSION_COLLABORATION_MODE_TRANSLATION',
    'SESSION_COMMANDS',
    'SESSION_MODES_PUBLICATION',
    'SESSION_MODES_PUBLICATION_BEFORE_CLOSED',
    'SESSION_PERMISSION_MODE_TRANSLATION',
    'SESSION_WORKING_DIRECTORY',
    'SESSION_WORKSPACE_GUIDANCE',
    'createSessionCommandSource',
    'createSessionModesPublication',
    'createSessionRuntimeContextTrust',
    'decodeSessionSlotRef',
    'encodeSessionSlotRef',
    'filesReachSchema',
    'historySessionOf',
    'projectSessionCollaborationMode',
    'projectSessionPermissionMode',
    'workingDirectorySchema',
  ])
  expect(typeof root['createSessionRuntimeContextTrust']).toBe('function')
})
