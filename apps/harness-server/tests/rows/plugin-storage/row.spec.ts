import { describe, expect, it } from 'vitest'
import { rowDeclarationOf } from '../../../src/row.ts'
import { pluginStorageRow } from '../../../src/rows/plugin-storage/index.ts'
import { rowManifests } from '../../../src/s0/stubs.ts'

describe('the plugin-storage row', () => {
  it('declares the manifest of the stub table: it provides the data of the plugins and needs the storage', () => {
    const declared = rowDeclarationOf(pluginStorageRow)
    expect(declared).toMatchObject({
      row: 'plugin-storage',
      implementation: 'real',
      lifecycle: { kind: 'none' },
      manifest: {
        provides: ['pluginData'],
        injects: ['dynamis', 'storage', 'tenantDomainLookup'],
      },
    })
    const stub = rowManifests.get(declared!.row)
    expect(stub?.provides).toEqual(['s0.pluginData'])
    expect(stub?.injects).toEqual(['s0.dynamis', 's0.storage', 's0.tenantDomainLookup'])
  })
})
