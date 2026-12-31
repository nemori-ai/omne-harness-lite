import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/computer-protocol')

it('the root entry gives the protocol, the mark of the setting, and nothing else at run time', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['KEEP_OUT_SETTING', 'computerProtocol'])
})
