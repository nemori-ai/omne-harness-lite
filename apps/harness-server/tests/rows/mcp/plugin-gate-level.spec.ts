import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { expect, it } from 'vitest'
import { pluginGateLevel } from '../../../src/rows/mcp/plugin-gate-level.ts'

const tenant = tenantCodec.parse(
  JSON.stringify({ organization: `org_${'1'.repeat(26)}`, account: `acc_${'2'.repeat(26)}` }),
)
const gate = (effective: object) => [{ item: 'invoke', kind: 'permission', own: 'auto', effective }]
const level = (items: unknown) => {
  if (!tenant.ok) throw new Error('tenant fixture')
  const settings = items === null ? undefined : { items: async () => items }
  return pluginGateLevel(
    { get: () => settings } as unknown as Context,
    tenant.value,
    'docs',
    'invoke',
  )
}

it.each([
  ['a value in force is that value', gate({ kind: 'value', value: 'auto' }), 'auto'],
  ['one nobody lets through is refused', gate({ kind: 'prohibited', by: 'tenant' }), 'deny'],
  ['one no value is left for is refused', gate({ kind: 'empty-bound' }), 'deny'],
  ['one no declaration interprets now cannot be told', gate({ kind: 'undeclared' }), 'unknown'],
  ['an item that is not there cannot be told', [], 'unknown'],
  ['settings that cannot be read cannot be told', 'unknown', 'unknown'],
  ['settings that are away cannot be told', null, 'unknown'],
])('%s', async (_name, items, expected) => {
  expect(await level(items)).toBe(expected)
})
