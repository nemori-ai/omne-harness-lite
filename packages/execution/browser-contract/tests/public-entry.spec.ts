import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/browser-contract')
const holdEntry = await import('@omne-harness/browser-contract/hold')
const testingEntry = await import('@omne-harness/browser-contract/testing')

it('the root entry exports the browser facility, its sign-in rules and the password mask', () => {
  const root = rootEntry as Record<string, unknown>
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

it('the hold entry exports the one rule of a hold alone', () => {
  expect(Object.keys(holdEntry)).toEqual(['barredHold'])
})

it('the testing entry exports the scripted browser, its site and the conformance suite', () => {
  const testing = testingEntry as Record<string, unknown>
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
