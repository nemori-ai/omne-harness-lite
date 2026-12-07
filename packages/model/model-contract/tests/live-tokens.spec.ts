import { estimateLiveTokens } from '@omne-harness/model-contract'
import { expect, it } from 'vitest'

it('estimates a live text as a token for every three UTF-8 bytes, rounded up', () => {
  expect(['', 'abc', 'abcd', '你好', 'é'].map(estimateLiveTokens)).toEqual([0, 1, 2, 2, 1])
})
