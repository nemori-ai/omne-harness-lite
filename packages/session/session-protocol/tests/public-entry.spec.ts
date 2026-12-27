import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/session-protocol')

it('the root entry exports the session/v2 contract and the user message derivation', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual([
    'REASONING_EFFORTS',
    'RUN_OUTCOMES',
    'sessionProtocol',
    'userMessage',
    'userMessageId',
    'userTextMessage',
  ])
})
