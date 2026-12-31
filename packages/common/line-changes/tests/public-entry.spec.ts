import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/line-changes')

it('gives the changes of a text, their bounds and the check of their shape', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'LINE_CHANGE_BOUNDS',
    'changedLines',
    'isLineChanges',
    'lineChanges',
    'lineCount',
    'linesOf',
  ])
})
