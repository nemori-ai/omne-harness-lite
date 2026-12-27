import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/workspace-tools')

it('the public entry exports the tool modules, their ports and the parameter protocol', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'answerText',
    'attachConventions',
    'attachWorkspaceSwitch',
    'conventionsOf',
    'createSwitchWorkspaceAuthor',
    'createWorkspaceAuthor',
    'lendConventions',
    'switchAdoption',
    'switchContract',
    'switchParameterCodec',
    'switchWorkspaceToolModule',
    'workspaceSwitchOf',
    'workspaceToolModule',
  ])
})
