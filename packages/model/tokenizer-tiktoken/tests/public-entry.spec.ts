import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/tokenizer-tiktoken')

it('the root entry exports createTiktokenExecutor as its only run-time value', () => {
  const root: object = rootEntry
  expect(Object.keys(root)).toEqual(['createTiktokenExecutor'])
})
