import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/assets-cordis-contract')

it('the root entry exports only the service keys, the name of the categories point, the entry of a held item and what an external row reads held assets with', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'ASSET_CATEGORIES_POINT',
    'PACKAGE_PART_BYTES',
    'PackageReadFailure',
    'assetCategoriesKey',
    'assetCategoryContributionsKey',
    'assetChangesKey',
    'assetManagementKey',
    'assetPublishingKey',
    'createHeldSync',
    'heldAssetReadsKey',
    'heldEntry',
    'heldPoint',
    'independentSettingsKey',
  ])
  expect(root['ASSET_CATEGORIES_POINT']).toBe('assets.categories')
  expect(root['assetCategoriesKey']).toBe('assetCategories')
  expect(root['assetChangesKey']).toBe('assetChanges')
  expect(root['assetManagementKey']).toBe('assetManagement')
  expect(root['assetPublishingKey']).toBe('assetPublishing')
  expect(root['independentSettingsKey']).toBe('independentSettings')
  expect(root['heldAssetReadsKey']).toBe('heldAssetReads')
  expect(root['assetCategoryContributionsKey']).toBe('assetCategoryContributions')
})
