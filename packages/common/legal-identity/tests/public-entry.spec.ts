import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/legal-identity')

it('publishes the adopted exports and the acting scope and access additions, nothing else', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(
    [
      'IDENTITY_TYPE_NAMES',
      'accountCodec',
      'accountEquals',
      'loginStateCodec',
      'loginStateEquals',
      'organizationCodec',
      'organizationEquals',
      'scopeLayerCodec',
      'scopeLayerEquals',
      'tenant',
      'tenantCodec',
      'tenantEquals',
      'access',
      'actingScopeCodec',
      'actingScopeEquals',
      'systemScope',
      'tenantScope',
      'workspaceCodec',
      'workspaceEquals',
    ].sort(),
  )
})
