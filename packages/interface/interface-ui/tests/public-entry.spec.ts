import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/interface-ui')

it('the root entry exports the answering of requests and the tryout runner, without Cordis', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'answerNow',
    'answerRequests',
    'measure',
    'measureFramed',
    'tryout',
    'waitFor',
  ])
})
