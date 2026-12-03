import { expect, it } from 'vitest'
import { isWebSearchConfigurationSchema } from '../src/page/assembly.tsx'
it('only overrides the declared search-reference schema', () => {
  const schema = {
    kind: 'object',
    entries: [
      { key: 'title', value: { kind: 'string', value: 'Web search configuration' } },
      {
        key: 'properties',
        value: {
          kind: 'object',
          entries: [
            { key: 'asset', value: { kind: 'object', entries: [] } },
            { key: 'holding', value: { kind: 'object', entries: [] } },
            { key: 'holdingRef', value: { kind: 'object', entries: [] } },
            { key: 'tenant', value: { kind: 'object', entries: [] } },
          ],
        },
      },
    ],
  } as const
  expect(isWebSearchConfigurationSchema(schema)).toBe(true)
  expect(isWebSearchConfigurationSchema({ kind: 'object', entries: [] })).toBe(false)
  expect(isWebSearchConfigurationSchema({ ...schema, entries: [schema.entries[0]] })).toBe(false)
})
