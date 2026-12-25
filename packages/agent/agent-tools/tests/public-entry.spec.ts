import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/agent-tools')

it('exports the Loops tool, its port and its protocol', () => {
  const root = rootEntry as Record<string, unknown>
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
