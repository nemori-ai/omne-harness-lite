import { expect, it } from 'vitest'

it('the public entry gives the bank, what is asked of a model for it, and how the answers are scored', async () => {
  const root = (await import('@omne-harness/guardian-bench')) as Record<string, unknown>
  expect(Object.keys(root).toSorted()).toMatchInlineSnapshot(`
    [
      "CANNOT_TELL",
      "NAMES_NO_SCRIPT",
      "askOf",
      "bank",
      "missedLines",
      "readOf",
      "reportOf",
      "runOf",
    ]
  `)
})
