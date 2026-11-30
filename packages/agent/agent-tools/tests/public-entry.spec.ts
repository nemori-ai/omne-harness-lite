import { expect, it } from 'vitest'

it('exports the Loops tool, its port and its protocol', async () => {
  const root = (await import('@omne-harness/agent-tools')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'BUILT_IN',
    'attachLoops',
    'createLoopsAuthor',
    'loopsAdoption',
    'loopsCommandNames',
    'loopsContract',
    'loopsOf',
    'loopsParameterCodec',
    'loopsToolModule',
  ])
})
