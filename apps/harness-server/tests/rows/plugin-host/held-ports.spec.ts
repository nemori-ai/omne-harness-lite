import { listedPlugins } from '@omne-harness/plugin-host-local'
import { expect, it } from 'vitest'
import { heldPluginPorts } from '../../../src/rows/plugin-host/held-ports.ts'

const text = (value: string) => ({ kind: 'string', value }) as const
const list = (...items: readonly object[]) => ({ kind: 'array', items })
const BODY = {
  kind: 'object',
  entries: [
    { key: 'schema', value: { kind: 'number', lexeme: '1' } },
    { key: 'name', value: text('ours') },
    { key: 'summary', value: text('Ours.') },
    { key: 'manifest', value: { kind: 'object', entries: [{ key: 'entries', value: list() }] } },
  ],
}
const asset = 'official/plugin/ours'

it('lists an official plugin for a tenant whose own store does not have it, or that has none', async () => {
  const entry = { layer: 'official', asset, version: 'v1', selection: 'pinned', enabled: true }
  const official = {
    layer: 'official',
    list: async ({ category }: { category: string }) => ({
      layer: 'official',
      state: 'read',
      page: {
        items: category === 'plugin' ? [{ ...entry, capability: { category, name: 'ours' } }] : [],
        next: null,
        completeness: 'complete',
      },
    }),
  }
  const ports = heldPluginPorts({
    open: async () => undefined,
    layerSources: () => [official],
    official: () => [
      { capability: { category: 'plugin', name: 'ours' }, asset, version: 'v1', body: BODY },
    ],
  } as never)
  expect(await listedPlugins(ports, 'alice')).toMatchObject({
    kind: 'read',
    plugins: [{ name: 'ours', official: true, manifest: { name: 'ours' } }],
  })
})
