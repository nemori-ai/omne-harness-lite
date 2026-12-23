import { expect, it } from 'vitest'

it('the root entry exports the browser facility, its sign-in rules and the password mask', async () => {
  const root = (await import('@omne-harness/browser-contract')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(
    [
      'BROWSER_BLOCK_KEY',
      'BROWSER_BLOCK_SCHEMA_JSON',
      'BROWSER_BLOCK_TITLE_CHARS',
      'BROWSER_BLOCK_URL_CHARS',
      'PASSWORD_MASK',
      'barredHold',
      'browserBlockSchema',
      'browserBlockValueOf',
      'browserFacility',
      'executionBrowserBindings',
      'executionBrowserBlock',
      'isSignInSubmit',
      'signInFieldOf',
    ].sort(),
  )
})

it('the hold entry exports the one rule of a hold alone', async () => {
  expect(Object.keys(await import('@omne-harness/browser-contract/hold'))).toEqual(['barredHold'])
})

it('the testing entry exports the scripted browser, its site and the conformance suite', async () => {
  const testing = (await import('@omne-harness/browser-contract/testing')) as Record<
    string,
    unknown
  >
  expect(Object.keys(testing).sort()).toEqual(
    [
      'BROWSER_TEST_SITE',
      'NotApplicable',
      'SCRIPTED_SITE_ORIGIN',
      'browserFacilityConformance',
      'browserTestPage',
      'createScriptedBrowserFacility',
      'runConformanceCase',
    ].sort(),
  )
})
