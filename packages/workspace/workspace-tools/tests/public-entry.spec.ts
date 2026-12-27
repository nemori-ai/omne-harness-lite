import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/workspace-tools')

it('the public entry exports the tool modules, their ports and their parameter protocols', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'COPIES_REFUSALS',
    'answerIsolatedCopies',
    'answerText',
    'attachConventions',
    'attachIsolatedCopies',
    'attachWorkspaceSwitch',
    'conventionsOf',
    'copiesAdoption',
    'copiesCommandNames',
    'copiesContract',
    'copiesParameterCodec',
    'createIsolatedCopiesAuthor',
    'createSwitchWorkspaceAuthor',
    'createWorkspaceAuthor',
    'isolatedCopiesOf',
    'isolatedCopiesToolModule',
    'lendConventions',
    'switchAdoption',
    'switchContract',
    'switchParameterCodec',
    'switchWorkspaceToolModule',
    'workspaceSwitchOf',
    'workspaceToolModule',
  ])
})
