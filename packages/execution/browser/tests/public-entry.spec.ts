import { expect, it } from 'vitest'

it('the root entry exports the instance, its policy and the page outline', async () => {
  const root = (await import('@omne-harness/browser')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'DEFAULT_BROWSER_POLICY',
    'OUTLINE_ROLES',
    'QUIET_MS',
    'TS_OUTLINE_OPERATOR',
    'changesBetween',
    'createBrowserInstance',
    'currentBrowserDecisionOracle',
    'currentOutlineOperator',
    'facilityResultOf',
    'instanceFacility',
    'matchesFor',
    'outlineOf',
    'sameTree',
    'setBrowserDecisionOracle',
    'setOutlineOperator',
    'structureOf',
    'textChangesBetween',
  ])
})

it('the testing entry exports a fake backend over a site of its own', async () => {
  const testing = (await import('@omne-harness/browser/testing')) as Record<string, unknown>
  expect(Object.keys(testing).sort()).toEqual([
    'FAKE_SITE_ORIGIN',
    'NO_SECRETS',
    'NO_TENANT_IDENTITY',
    'createFakeBrowserBackend',
    'memoryTenantIdentity',
    'secretsFrom',
  ])
})
