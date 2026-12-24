import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/interface-tools')

it('exports the tool, how a call is bound to where it looks, and how its parameters are read', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'APP_VIEW',
    'actContract',
    'actParameterCodec',
    'appViewAdoption',
    'appViewOf',
    'appViewToolModule',
    'attachAppView',
    'createAppViewAuthor',
    'lookContract',
    'lookParameterCodec',
    'modeOfArguments',
    'nowContract',
    'nowParameterCodec',
  ])
})
