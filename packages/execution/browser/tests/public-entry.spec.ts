import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/browser')
const testingEntry = await import('@omne-harness/browser/testing')

it('the root entry exports the instance, its policy and the page outline', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'DEFAULT_BROWSER_POLICY',
    'OUTLINE_ROLES',
    'QUIET_MS',
    'Stopped',
    'changesBetween',
    'createBrowserInstance',
    'facilityResultOf',
    'instanceFacility',
    'keptSites',
    'matchesFor',
    'outlineOf',
    'renderStructure',
    'sameTree',
    'siteOf',
    'structureNodesOf',
    'structureOf',
    'textChangesBetween',
  ])
})

it('the testing entry exports a fake backend over a site of its own', () => {
  const testing = testingEntry as Record<string, unknown>
  expect(Object.keys(testing).sort()).toEqual([
    'FAKE_SILENT_ORIGIN',
    'FAKE_SITE_ORIGIN',
    'NO_SECRETS',
    'NO_TENANT_IDENTITY',
    'createFakeBrowserBackend',
    'memoryTenantIdentity',
    'secretsFrom',
  ])
})
