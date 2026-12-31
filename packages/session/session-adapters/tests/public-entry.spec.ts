import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/session-adapters')

it('root entry exports the pure functions that have landed', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'EARLIER_SESSION_WORKING_DIRECTORIES',
    'EARLIER_SESSION_WORKSPACE_GUIDANCES',
    'PASSAGES_MENTION_SOURCE',
    'SESSION_COLLABORATION_MODE_TRANSLATION',
    'SESSION_COMMANDS',
    'SESSION_MODES_PUBLICATION',
    'SESSION_MODES_PUBLICATION_BEFORE_CLOSED',
    'SESSION_MODES_PUBLICATION_BEFORE_REVIEW',
    'SESSION_PERMISSION_MODE_TRANSLATION',
    'SESSION_WORKING_DIRECTORY',
    'SESSION_WORKSPACE_GUIDANCE',
    'createFilesTouched',
    'createOthersChanged',
    'createPassagesSource',
    'createSessionCommandSource',
    'createSessionModesPublication',
    'createSessionRuntimeContextTrust',
    'decodeSessionSlotRef',
    'encodeSessionSlotRef',
    'filesInNews',
    'filesReachSchema',
    'historySessionOf',
    'projectSessionCollaborationMode',
    'projectSessionPermissionMode',
    'stepLimit',
    'untilHandedIn',
    'workingDirectorySchema',
  ])
  expect(typeof root['createSessionRuntimeContextTrust']).toBe('function')
})
