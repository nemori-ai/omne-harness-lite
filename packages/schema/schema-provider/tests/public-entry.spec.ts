import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/schema-provider')

it('exports the accepted schema provider entry points', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(
    [
      'close',
      'createSchemaProvider',
      'defineSchema',
      'jsonSchemaDefinition',
      'lease',
      'refresh',
      'validate',
      'zodDefinition',
    ].sort(),
  )
})
