import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/workspace-tools')

it('the public entry exports the tool module, its port and its parameter protocol', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'answerText',
    'attachWorkspaceSwitch',
    'createSwitchWorkspaceAuthor',
    'switchAdoption',
    'switchContract',
    'switchParameterCodec',
    'switchWorkspaceToolModule',
    'workspaceSwitchOf',
  ])
})
