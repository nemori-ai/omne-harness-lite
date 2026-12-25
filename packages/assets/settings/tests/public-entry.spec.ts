import { expect, it } from 'vitest'

const rootEntry = await import('../src/index.ts')

it('exports the pure declaration and evaluation contract', () => {
  const root = rootEntry
  expect(root.defineSettings).toBeTypeOf('function')
  expect(root.evaluateSettings).toBeTypeOf('function')
  expect(root.SettingDefinitionsSchema).toBeDefined()
})
