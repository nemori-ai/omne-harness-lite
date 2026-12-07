import { expect, it } from 'vitest'
import {
  capabilityId,
  createCategoryPoint,
  pinBody,
  readBodyText,
  projectAssetSettings,
  referencesOf,
  type BodyContract,
} from '../src/index.ts'
import { defineSettings } from '@omne-harness/settings'
import { contractsFor, type CategoryContracts } from '@omne-harness/assets'
const body = readBodyText('{"enabled":true}', {
  maxBytes: 1000,
  maxDepth: 8,
  maxItems: 100,
  maxMembers: 100,
  maxStringLength: 100,
  maxNumberLength: 100,
})
const id = capabilityId('service', 'example')
if (body.kind !== 'ok' || !id.ok) throw new Error('invalid fixture')
const pinned = pinBody({
  identity: id.id,
  version: 'release-1',
  source: 'owner-source',
  body: body.value,
})
const checked = defineSettings({
  providerId: 'example',
  definitionId: 'preferences',
  version: '1',
  groups: [
    {
      id: 'general',
      parentId: null,
      title: 'General',
      description: 'Common preferences',
      order: 0,
    },
  ],
  items: [
    {
      id: 'enabled',
      groupId: 'general',
      category: 'preference',
      presentation: {
        title: 'Show tips',
        description: 'Show help during use',
        impact: 'Used on next read',
        clear: 'Use the outer value',
        adoption: 'next-read',
      },
      valueSchema: { type: 'boolean' },
      default: { kind: 'value', value: false },
      merge: 'override',
      sensitivity: 'ordinary',
    },
  ],
})
if (checked.kind !== 'defined') throw new Error('invalid settings')
const definition = checked.definition
function category(settings?: BodyContract['settings']): BodyContract {
  return {
    category: 'service',
    schema: { kind: 'null' },
    judge: () => ({ ok: true }),
    deriveDeclarations: () => ({ entries: [] }),
    references: () => [],
    ...(settings ? { settings } : {}),
  }
}
function only(contract: BodyContract): CategoryContracts {
  return { lookup: name => (name === contract.category ? contract : undefined) }
}
it('derives settings from the selected fixed body and preserves concrete asset identity', async () => {
  let selected: unknown
  const registry = only(
    category((body, context) => {
      selected = { body, context }
      return definition
    }),
  )
  expect(await projectAssetSettings(registry, { assetRef: 'asset-a', pinned })).toMatchObject({
    kind: 'declared',
    assetRef: 'asset-a',
    version: 'release-1',
    source: 'owner-source',
    definition,
  })
  expect(await projectAssetSettings(registry, { assetRef: 'asset-b', pinned })).toMatchObject({
    kind: 'declared',
    assetRef: 'asset-b',
  })
  expect(selected).toEqual({
    body: pinned.body,
    context: { assetRef: 'asset-b', capabilityName: 'example', definition: 'release-1' },
  })
})
it('allows categories without settings and does not create a holding', async () => {
  const registry = only(category())
  expect(await projectAssetSettings(registry, { assetRef: 'asset-a', pinned })).toEqual({
    kind: 'none',
  })
})
it('distinguishes absent category, invalid body and unavailable declaration provider', async () => {
  expect(
    await projectAssetSettings(contractsFor(createCategoryPoint(), null), {
      assetRef: 'asset-a',
      pinned,
    }),
  ).toEqual({
    kind: 'rejected',
    reason: 'unknown_category',
  })
  const rejecting = only({ ...category(), judge: () => ({ ok: false, rejected: 'invalid' }) })
  expect(await projectAssetSettings(rejecting, { assetRef: 'asset-a', pinned })).toEqual({
    kind: 'rejected',
    reason: 'invalid_body',
  })
  const unavailable = only(
    category(() => {
      throw new Error('private details')
    }),
  )
  expect(await projectAssetSettings(unavailable, { assetRef: 'asset-a', pinned })).toEqual({
    kind: 'rejected',
    reason: 'provider_unavailable',
  })
})
it('rejects invalid semantic metadata from a provider', async () => {
  const registry = only(
    category(() => ({ ...definition, groups: [{ ...definition.groups[0]!, title: '' }] })),
  )
  expect(await projectAssetSettings(registry, { assetRef: 'asset-a', pinned })).toEqual({
    kind: 'rejected',
    reason: 'invalid_declaration',
  })
})
it('awaits a category that answers later, as the code of a plugin does, and a failure there is unavailable', async () => {
  const later = only({
    ...category(async () => definition),
    judge: async () => ({ ok: true as const }),
  })
  expect(await projectAssetSettings(later, { assetRef: 'asset-a', pinned })).toMatchObject({
    kind: 'declared',
    definition,
  })
  const refusing = only({ ...category(), judge: async () => ({ ok: false, rejected: 'invalid' }) })
  expect(await projectAssetSettings(refusing, { assetRef: 'asset-a', pinned })).toEqual({
    kind: 'rejected',
    reason: 'invalid_body',
  })
  const failing = only(category(() => Promise.reject(new Error('private details'))))
  expect(await projectAssetSettings(failing, { assetRef: 'asset-a', pinned })).toEqual({
    kind: 'rejected',
    reason: 'provider_unavailable',
  })
})
it('reads what a body references from the contract its category gives now; a category gone since throws', async () => {
  const files = capabilityId('tool', 'Files')
  if (!files.ok) throw new Error('invalid fixture')
  let asked: unknown
  const registry = only({
    ...category(),
    references: (body, context) => {
      asked = { body, context }
      return [files.id]
    },
  })
  expect(await referencesOf(registry, { assetRef: 'asset-a', pinned })).toEqual([files.id])
  expect(asked).toEqual({
    body: pinned.body,
    context: { assetRef: 'asset-a', capabilityName: 'example', definition: 'release-1' },
  })
  await expect(
    referencesOf(contractsFor(createCategoryPoint(), null), { assetRef: 'asset-a', pinned }),
  ).rejects.toThrow('category service is not there')
})
