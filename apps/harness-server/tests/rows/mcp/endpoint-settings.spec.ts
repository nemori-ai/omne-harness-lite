import { expect, it } from 'vitest'
import { settingsOfEndpoint } from '../../../src/rows/mcp/endpoint-settings.ts'
import { fixtureTenant } from '../../entry/support.ts'

const TENANT = fixtureTenant('a')
const placed = (key: string, kind: string) => ({
  owner: { kind: 'independent', providerId: 'plugin:platform', definitionId: `mcp:${key}` },
  item: 'target',
  revision: '1',
  kind,
  effective: { value: { kind: 'unset' } },
})
const serviceOf = (rows: readonly object[]) =>
  ({ rows: async () => rows, items: async () => 'unknown' }) as never

it('an endpoint a plugin placed is unknown while its own settings are not settled, and not because those of another are', async () => {
  const rows = [placed('docs', 'unsettled'), placed('desk', 'ordinary')]
  const read = (key: string) =>
    settingsOfEndpoint(serviceOf(rows), TENANT, `plugin:platform@held-1/${key}`)
  expect(await read('docs')).toBe('unknown')
  expect(await read('desk')).toEqual(new Map([['target', { kind: 'unset', revision: '1' }]]))
})
