import { describe, expect, it } from 'vitest'
import {
  capabilityId,
  createCategoryPoint,
  createTenantManagement,
  emptyLayerStore,
  type CapabilityId,
  type OfficialAsset,
} from '@omne-harness/assets'

const id = (name: string): CapabilityId => {
  const made = capabilityId('note', name)
  if (!made.ok) throw new Error('identity')
  return made.id
}
const official: OfficialAsset = {
  capability: id('brought'),
  asset: 'official/note/brought',
  version: 'v1',
  body: { kind: 'string', value: 'body' },
} as OfficialAsset

const management = createTenantManagement<string>({
  acting: { admit: async () => 'admitted' },
  categories: createCategoryPoint(),
  publishing: {} as never,
  storeOf: async () => emptyLayerStore([]),
  official: () => [official],
})
const scope = { tenant: 't', principal: 'p' }

describe('a tenant that never kept an asset', () => {
  it('reads what the deployment brings, and of anything else that it is not there: neither is unknown', async () => {
    expect(await management.files({ ...scope, capability: id('brought') })).toMatchObject({
      kind: 'body',
      version: 'v1',
    })
    expect(await management.files({ ...scope, capability: id('mine') })).toEqual({ kind: 'absent' })
    expect(await management.staged({ ...scope, upload: 'none' })).toEqual({ kind: 'absent' })
    expect(await management.recallById({ ...scope, operationId: 'none' })).toEqual({
      kind: 'absent',
    })
    expect(await management.remove({ ...scope, operationId: 'o', holding: 'h' })).not.toMatchObject(
      { kind: 'changed' },
    )
  })
})
