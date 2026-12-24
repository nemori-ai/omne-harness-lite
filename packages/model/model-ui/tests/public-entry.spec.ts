import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/model-ui')

it('the root entry exports the list of choices and its wording, and no Cordis binding', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['createModelChoices', 'noteOf'])
})
