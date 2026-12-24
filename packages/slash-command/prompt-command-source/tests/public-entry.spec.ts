import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/prompt-command-source')

it('the public entry is the prompt command category and its entry source', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'PROMPT_CATEGORY',
    'PROMPT_FILE',
    'PROMPT_SPACE',
    'createPromptEntrySource',
    'heldPrompts',
    'onePrompt',
    'paramsOf',
    'promptBodyContract',
    'promptCategoryDisplay',
    'promptCommandsPoint',
    'promptLayout',
    'promptOf',
    'promptProblem',
  ])
})
