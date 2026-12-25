import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/runtime-context')

it('the root entry exports the one mechanism factory and its configuration resolver', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(
    ['RUNTIME_CONTEXT_DEFAULTS', 'createRuntimeContext', 'resolveRuntimeContextConfig'].sort(),
  )
})
