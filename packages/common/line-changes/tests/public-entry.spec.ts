import { expect, it } from 'vitest'

it('gives the changes of a text, their bounds and the check of their shape', async () => {
  const root = (await import('@omne-harness/line-changes')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'LINE_CHANGE_BOUNDS',
    'changedLines',
    'isLineChanges',
    'lineChangeEffort',
    'lineChanges',
    'linesOf',
  ])
})
