import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/session-adapters')

it('root entry exports the pure functions that have landed', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'SESSION_COLLABORATION_MODE_TRANSLATION',
    'SESSION_COMMANDS',
    'SESSION_MODES_PUBLICATION',
    'SESSION_MODES_PUBLICATION_BEFORE_CLOSED',
    'SESSION_PERMISSION_MODE_TRANSLATION',
    'SESSION_WORKING_DIRECTORY',
    'SESSION_WORKING_DIRECTORY_BEFORE_DRB',
    'SESSION_WORKSPACE_GUIDANCE',
    'createFilesTouched',
    'createSessionCommandSource',
    'createSessionModesPublication',
    'createSessionRuntimeContextTrust',
    'decodeSessionSlotRef',
    'encodeSessionSlotRef',
    'historySessionOf',
    'projectSessionCollaborationMode',
    'projectSessionPermissionMode',
    'workingDirectorySchema',
  ])
  expect(typeof root['createSessionRuntimeContextTrust']).toBe('function')
})
