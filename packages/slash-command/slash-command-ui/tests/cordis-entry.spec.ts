import { expect, it } from 'vitest'

const cordisEntry = await import('@omne-harness/slash-command-ui/cordis')

it('the cordis entry makes the module and names the key the assembly hands to the composer', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual([
    'createSlashCommandUiModule',
    'slashCommandComposerKey',
  ])
  expect(cordis['slashCommandComposerKey']).toBe('slash-command.composer')
})
